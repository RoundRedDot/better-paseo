---
name: better-paseo-delivery
description: Verify repeated Better Paseo delivery checks, test reports or local plugin startup. Skip simple Git status, commit drafting and feature development.
---

# Better Paseo delivery checks

For a file list or small change use Git directly. Review the scoped diff first. For repeated large diffs run `python3 -B <skill-dir>/scripts/summary.py --repo <checkout-root>` (Python 3.11+). Reopen evidence if the key changes or ownership is unclear.

- For evidence keys and test reports follow [check evidence](references/checks.md). For local installation read [plugin startup](references/runtime.md). Combined inputs share `--max-age` so use the shorter lifetime or check separately.
- Preserve isolation, local fast-forward, installation and user verification order. Verify settings and rollback separately. Startup cannot establish UI acceptance. Confirm acceptance of the exact revision and push permission in this conversation.
- Use `--message-file <path>` to screen a proposed English Conventional Commit. It checks ASCII and header shape only. Read the full message for language and meaning.
- Only `--remote-main` requests a remote read. Use it immediately before and after an authorized push to compare `origin` main against local `main`. No fetch, install, commit, push or notification is performed.

Keep snapshots, log text and private settings out of the repository. See `tests/test_summary.py` for synthetic examples.
