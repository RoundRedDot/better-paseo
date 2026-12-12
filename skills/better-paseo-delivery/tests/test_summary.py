import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/summary.py"
CONTEXT = ("--task", "test-1", "--check", "npm test", "--environment", "node fixture")


class SummaryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.repo = self.base / "sample"
        self.repo.mkdir()
        self.env = dict(PATH=os.environ["PATH"], HOME=str(self.base), GIT_CONFIG_NOSYSTEM="1",
                        PYTHONDONTWRITEBYTECODE="1")
        self.git("init", "-q", "--template=", "-b", "main")
        self.file = self.repo / "file"
        self.file.write_text("one")
        (self.repo / "binary").write_bytes(b"\0one")
        self.git("add", "file", "binary")
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.com",
                 "commit", "-qm", "test: add fixture")
        self.sha = self.git("rev-parse", "HEAD").strip()

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, env=self.env, text=True)

    def cli(self, *args, code=0):
        proc = subprocess.run([sys.executable, "-B", str(SCRIPT), *args], env=self.env,
                              cwd=self.repo, text=True, capture_output=True)
        self.assertEqual(proc.returncode, code, proc.stderr)
        if code == 2:
            self.assertEqual(proc.stdout, "")
            return
        self.assertEqual(proc.stderr, "")
        return json.loads(proc.stdout)

    def test_summary_counts_without_content_or_index_writes(self):
        self.file.write_text("first")
        self.git("add", "file")
        self.file.write_text("private data")
        (self.repo / "new\nname").write_text("private data")
        index = self.repo / ".git/index"
        before = (index.stat().st_mtime_ns, index.read_bytes())
        result = self.cli()
        self.assertEqual((result["staged"], result["unstaged"], result["untracked"]), (1, 1, 1))
        self.assertEqual(result["main"], self.sha)
        self.assertEqual(result["branch"], "main")
        self.assertNotIn("private", json.dumps(result))
        self.assertNotIn("remote", result)
        self.assertNotIn("key", result)
        self.assertEqual(result["report"], "unverified")
        self.assertEqual(before, (index.stat().st_mtime_ns, index.read_bytes()))

    def test_same_path_content_staging_and_modes_change_the_key(self):
        def key():
            return self.cli(*CONTEXT)["key"]
        keys = [key()]
        self.assertEqual(keys[0], key())
        self.file.write_text("two")
        keys.append(key())
        self.file.write_text("new")
        keys.append(key())
        self.git("add", "file")
        keys.append(key())
        extra = self.repo / "extra"
        extra.write_text("a")
        keys.append(key())
        extra.write_text("b")
        keys.append(key())
        binary = self.repo / "binary"
        binary.write_bytes(b"\0two")
        keys.append(key())
        self.file.chmod(0o755)
        keys.append(key())
        binary.unlink()
        keys.append(key())
        self.assertEqual(len(set(keys)), 9)

    def test_check_context_and_checkout_are_bound(self):
        key = self.cli(*CONTEXT)["key"]
        for index in (1, 3, 5):
            context = list(CONTEXT)
            context[index] += "-other"
            self.assertNotEqual(self.cli(*context)["key"], key)
        clone = self.base / "other"
        self.git("clone", "-q", "--local", "--template=", ".", str(clone))
        self.assertNotEqual(self.cli(*CONTEXT, "--repo", clone)["key"], key)

    def test_sensitive_and_symlink_files_disable_reuse(self):
        (self.repo / "link").symlink_to(self.base / "missing")
        self.assertEqual(self.cli(*CONTEXT)["key_blocked"], "unsupported_file")
        (self.repo / "link").unlink()
        (self.repo / ".env.test").write_text("fixture")
        result = self.cli(*CONTEXT)
        self.assertEqual(result["key_blocked"], "sensitive_path")
        self.assertNotIn("key", result)

    def test_existing_reports_only_match_exact_recent_evidence(self):
        path = self.base / "check.json"
        args = (*CONTEXT, "--max-age", "60", "--report", path)
        key = self.cli(*CONTEXT)["key"]
        self.assertEqual(self.cli(*args)["report"], "unverified")
        now = datetime.now(timezone.utc)
        good = dict(key=key, finished_at=now.isoformat(), result="passed")
        for patch, expected in [
            ({}, "passed"), ({"result": "failed"}, "failed"), ({"key": "other"}, "unverified"),
            ({"finished_at": (now - timedelta(hours=1)).isoformat()}, "unverified"),
            ({"finished_at": (now + timedelta(hours=1)).isoformat()}, "unverified"),
            ({"finished_at": "bad"}, "unverified"), ({"authorized": True}, "unverified"),
        ]:
            with self.subTest(patch=patch):
                path.write_text(json.dumps({**good, **patch}))
                self.assertEqual(self.cli(*args)["report"], expected)
        path.write_text(json.dumps(good))
        self.file.write_text("different")
        self.assertEqual(self.cli(*args)["report"], "unverified")

    def test_hidden_index_entries_block_existing_report(self):
        report = self.base / "check.json"
        report.write_text(json.dumps(dict(key=self.cli(*CONTEXT)["key"], result="passed",
                                         finished_at=datetime.now(timezone.utc).isoformat())))
        for flag in ("assume-unchanged", "skip-worktree"):
            with self.subTest(flag=flag):
                self.git("update-index", "--" + flag, "file")
                self.file.write_text("hidden change")
                result = self.cli(*CONTEXT, "--report", report, "--max-age", "60")
                self.file.write_text("one")
                self.git("update-index", "--no-" + flag, "file")
                self.assertNotIn("key", result)
                self.assertEqual(result["report"], "unverified")

    def test_stat_only_change_preserves_index_and_key(self):
        key = self.cli(*CONTEXT)["key"]
        os.utime(self.file, (1600000000, 1600000000))
        index = self.repo / ".git/index"
        before = index.read_bytes(), index.stat().st_mtime_ns
        self.assertEqual(self.cli(*CONTEXT)["key"], key)
        self.assertEqual(before, (index.read_bytes(), index.stat().st_mtime_ns))

    def test_ambiguous_reports_never_pass(self):
        report = self.base / "report.json"
        key = self.cli(*CONTEXT)["key"]
        now = datetime.now(timezone.utc).isoformat()
        raw = json.dumps(dict(key=key, result="passed", finished_at=now))
        self.cli(*CONTEXT, "--report", report, code=2)
        for field in ('"result":"failed"', '"key":"wrong"'):
            for payload in ("{" + field + "," + raw[1:], raw[:-1] + "," + field + "}"):
                with self.subTest(field=field, payload=payload):
                    report.write_text(payload)
                    self.assertEqual(self.cli(*CONTEXT, "--report", report, "--max-age", "60")["report"],
                                     "unverified")

    def test_message_and_no_authorization_flags(self):
        message = self.base / "message"
        for text, expected in [("fix(ui): correct layout", True), ("wrong", False),
                               ("fix: correct layout\n\n中文", False)]:
            message.write_text(text)
            self.assertEqual(self.cli("--message-file", message)["message_format"], expected)
        for flag in ("--approved", "--push", "--accepted", "--push-authorized"):
            self.cli(flag, code=2)
        self.cli("--check", "touch should-not-exist", code=2)
        self.cli(*CONTEXT[:3], "touch should-not-exist", *CONTEXT[4:])
        self.assertFalse((self.repo / "should-not-exist").exists())

    def test_remote_query_only_reads_main_in_local_fixture(self):
        self.assertEqual(self.cli("--remote-main", code=1), {"error": "evidence_unavailable"})
        remote = self.base / "origin"
        self.git("clone", "-q", "--bare", "--template=", ".", str(remote))
        self.git("remote", "add", "origin", str(remote))
        before = self.git("show-ref")
        result = self.cli("--remote-main")
        self.assertEqual(result["remote"], {"ref": "refs/heads/main", "sha": self.sha})
        self.assertEqual(before, self.git("show-ref"))
        self.assertFalse((self.repo / ".git/FETCH_HEAD").exists())

    def test_runtime_evidence_is_bound_to_checkout_plugin_and_latest_start(self):
        checkout = self.base / "checkout"
        self.git("clone", "-q", "--local", "--template=", ".", str(checkout))
        path = self.base / "snapshot.json"
        start = datetime.now(timezone.utc) - timedelta(minutes=2)
        def event(seq, message, offset):
            return dict(sequence=seq, stream="stdout", message="[paseo] " + message,
                        timestamp=(start + timedelta(seconds=offset)).isoformat())
        loading = event(1, "Loading plugin", 1)
        ready = event(2, "Plugin ready", 2)
        def run(entries, *, record=None, status="running", log_id="better-paseo", folder=checkout,
                captured=55, enabled=True, kind="git", commit=None, since=start):
            plugin = dict(id="better-paseo", enabled=enabled, status=status, path=str(folder),
                          installation=dict(identity=dict(kind=kind), currentRevision=record or self.sha))
            logs = dict(pluginId=log_id, entries=entries)
            if commit:
                plugin["commit"] = commit
            data = dict(plugin=plugin, logs=logs)
            if captured is not None:
                data["captured_at"] = (start + timedelta(seconds=captured)).isoformat()
            path.write_text(json.dumps(data))
            return self.cli("--plugin-snapshot", path, "--checkout", checkout,
                            "--since", since.isoformat(), "--max-age", "3600")["plugin"]
        ok = run([loading, ready])
        self.assertEqual((ok["versions"], ok["runtime"], ok["ready_at"]),
                         ("match", "running", ready["timestamp"]))
        report = self.base / "report.json"
        report.write_text(json.dumps(dict(key=self.cli(*CONTEXT)["key"], result="passed",
                                         finished_at=datetime.now(timezone.utc).isoformat())))
        combined = self.cli(*CONTEXT, "--report", report, "--max-age", "30",
                            "--plugin-snapshot", path, "--checkout", checkout, "--since", start.isoformat())
        self.assertEqual(combined["report"], "passed")
        self.assertEqual(combined["plugin"]["runtime"], "unverified")
        for entries in ([ready], [event(1, "Loading plugin", -5), event(2, "Plugin ready", -4)],
                        [loading, ready, event(3, "Stopping plugin", 3)],
                        [loading, ready, event(3, "Loading plugin", 3)],
                        [loading, event(3, "Plugin ready", 2)], [loading, event(2, "Plugin ready", 300)]):
            self.assertEqual(run(entries)["runtime"], "unverified")
        for patch in ({"status": "disabled"}, {"folder": self.repo}, {"log_id": "other"},
                      {"kind": "directory"}, {"enabled": False}, {"commit": "0" * 40},
                      {"since": start.replace(tzinfo=None)}, {"captured": None},
                      {"captured": 86400}):
            self.assertEqual(run([loading, ready], **patch)["runtime"], "unverified")
        old = run([event(1, "Loading plugin", -7200), event(2, "Plugin ready", -7199)],
                  captured=-7100, since=start - timedelta(hours=3))
        self.assertEqual(old["runtime"], "unverified")
        mismatch = run([loading, ready], record="0" * 40)
        self.assertEqual((mismatch["versions"], mismatch["runtime"]), ("mismatch", "unverified"))

        after_capture = run([event(1, "Loading plugin", 40), event(2, "Plugin ready", 56)])
        self.assertEqual(after_capture["runtime"], "unverified")
        self.cli("--plugin-snapshot", path, "--checkout", checkout, "--since", start.isoformat(), code=2)
        for name in ("file", "new"):
            with self.subTest(name=name):
                dirty = checkout / name
                dirty.write_text("hotfix")
                state = run([loading, ready])
                if name == "file":
                    dirty.write_text("one")
                else:
                    dirty.unlink()
                self.assertNotEqual(state["versions"], "match")
                self.assertNotIn("ready_at", state)
        self.assertEqual(run([loading, ready])["runtime"], "running")
        self.git("-C", str(checkout), "update-index", "--assume-unchanged", "file")
        hidden = run([loading, ready])
        self.assertEqual(hidden["versions"], "unverified")
        self.assertNotIn("ready_at", hidden)
        self.git("-C", str(checkout), "update-index", "--no-assume-unchanged", "file")

        # A different task advances main while the previous plugin is still running.
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.com",
                 "commit", "--allow-empty", "-qm", "test: advance main")
        stale = run([loading, ready])
        self.assertEqual(stale["checkout"], self.sha)
        self.assertEqual((stale["versions"], stale["runtime"]), ("mismatch", "unverified"))
        new_main = self.git("rev-parse", "main").strip()
        wrong_checkout = run([loading, ready], record=new_main)
        self.assertEqual(wrong_checkout["versions"], "mismatch")
        self.assertNotIn("ready_at", wrong_checkout)

    def test_clean_detached_checkout_and_new_head(self):
        initial = self.cli(*CONTEXT)
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.com",
                 "commit", "--allow-empty", "-qm", "test: change head")
        updated = self.cli(*CONTEXT)
        self.assertNotEqual(initial["key"], updated["key"])
        self.git("checkout", "-q", "--detach", self.sha)
        detached = self.cli(*CONTEXT)
        self.assertEqual(detached["main"], updated["head"])
        self.assertEqual(detached["head"], initial["head"])
        self.assertEqual(detached["branch"], "HEAD")
        self.assertNotEqual(detached["key"], initial["key"])

    def test_conflicts_block_reuse(self):
        self.git("checkout", "-qb", "side")
        for branch in ("side", "main"):
            self.git("checkout", "-q", branch)
            self.file.write_text(branch)
            self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.com",
                     "commit", "-qam", "test: modify file")
        merge = subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=test@example.com",
                                "merge", "side"], cwd=self.repo, env=self.env, capture_output=True)
        self.assertEqual(merge.returncode, 1, merge.stderr)
        result = self.cli(*CONTEXT)
        self.assertEqual(result["key_blocked"], "conflicts")
        self.assertNotIn("key", result)


if __name__ == "__main__":
    unittest.main()
