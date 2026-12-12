---
name: better-paseo-delivery
description: Summarize Better Paseo Git changes, check reports and local plugin startup evidence before delivery. Use for commit, local validation or push checks. Skip feature development and commit drafting alone.
---

# Better Paseo delivery checks

Run `python3 -B <skill-dir>/scripts/summary.py --repo <checkout-root>` with Python 3.11+. Start with the compact JSON. Read the scoped diff for the first review, changed evidence or unclear ownership. The counts alone cannot identify which files belong to this task.

- Keep each operation within the current request. Follow the repository's isolation, local fast-forward, installation and user verification order. Check settings and rollback availability separately. A running plugin cannot establish UI acceptance. Confirm acceptance of the exact revision and explicit push permission in this conversation before pushing.
- Use `--message-file <path>` to screen a proposed English Conventional Commit. It checks ASCII and header shape only. Read the full message for language and meaning.
- To compare existing check evidence, supply `--task <id> --check '<exact command>' --environment '<versions and configuration digest>'`. The command is data only. Use the returned key only for this host, checkout and task. Capture it before and after the check and discard evidence if it changes. Include ignored inputs in the environment digest. If they cannot be verified safely, skip reuse. A `key_blocked` result prevents reuse. Hidden index entries also make change counts incomplete.
- With the same context, `--report <file> --max-age <seconds>` reads a trusted JSON report outside the checkout containing exactly `key`, `finished_at` (ISO 8601 with offset) and `result` (`passed` or `failed`). The report and plugin snapshot share one age limit when checked together. If freshness requirements differ, check them separately or use the shorter lifetime. Missing, stale or mismatched evidence is unverified. The helper never runs checks or creates reports.
- After local installation, use `--plugin-snapshot <file> --checkout <installed-root> --since <installation-start> --max-age <seconds>` with fresh local evidence. The JSON object contains `captured_at` (ISO 8601 with offset), `plugin` (one Better Paseo list item) and `logs` (its `pluginId` and ordered `entries`). Use a timezone-aware start time. The snapshot must be captured after readiness and within the given age limit. Compare the task’s `head` with `main` separately. A match covers only local `main`, the installation revision and the clean installation checkout HEAD. Paseo derives the recorded revision from the checkout. Check the latest loading and ready events separately. Re-read live state before acting.
- Only `--remote-main` requests a remote read. Use it immediately before and after an authorized push to compare `origin` main against local `main`. No fetch, install, commit, push or notification is performed.

Keep snapshots, log text and private settings out of the repository. See `tests/test_summary.py` for synthetic examples.
