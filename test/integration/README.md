# Integration tests

These tests run the Tasks board's data layer (`client/tasks/data`) against a
real Paseo daemon through the real `@getpaseo/client`, instead of the fake in
`test/unit/helpers/fake-paseo.ts`. They exist because a fake only enforces
what its author knew: on 2026-11-15 the board read the first page of the
workspace list as the whole list, the fake returned every workspace on one
page, and every unit test passed while the main checkout's tasks sat in the
archived lane (232 workspaces, 200 per page).

```bash
npm run test:integration
```

They need Paseo installed (`/Applications/Paseo.app`, or `PASEO_BIN` pointing
at a `paseo` CLI). Without it every suite skips. They are not part of
`npm test` or CI.

Each suite starts its own daemon on a temporary home and a free port and
deletes it afterwards. They never touch `~/.paseo` or port 6767.

| Suite | What it covers |
| --- | --- |
| `lanes-seeded.test.ts` | Stored agent records in every lane state, 205 workspaces and 230 old unread agents (more than one page each). Compares every card with `helpers/lane-oracle.ts`, then again after a daemon restart and reconnect, and after a refresh. |
| `lanes-live.test.ts` | Real turns from the test provider in `lane-provider/`: running, needs input, failed, stopped, read on another device, archived, an archived workspace, a parent waiting on its subtask, a task waiting on one it handed off through Paseo's agent tools (`waitingOn`; this daemon injects them), many tasks at once. Each card's lane is recorded render by render, so a card that passes through a wrong lane fails even if it ends in the right one. |
| `completed-card-click.test.ts` | Clicks a completed card without a last prompt in the installed Paseo web client. Verifies that its details open and the card stays in done while the daemon restores its history. Requires Google Chrome. Set `BP_CARD_CLICK_PLUGIN_REF` to run against an older plugin revision. |
| `steps-pill.test.ts` | The Agent steps pill's agent list (`watchAgentPills`): the daemon takes the request as sent, an existing agent gets its pill from the first page, a new one (also in a background workspace) while its first turn still runs. |
| `translation-helper.test.ts` | Runs translation through an ordinary helper using a synthetic provider on a private daemon. Covers the conversation model, the configured model, the prompt sent to the provider, and helper cleanup. |
| `restore-worktree.test.ts` | Archives a worktree workspace on a private daemon and checks that the Tasks board offers Unarchive, restores the missing worktree, and reopens its agent. |
| `details-composer.test.ts` | Opens a Markdown reply link in the installed web client, resizes the panel and window with the chat outline on and off, and checks the composer, controls, Send button and preserved draft. Needs Google Chrome and a Paseo build with chat rails. |
| `gutter-selection.test.ts` | A real source file that wraps and ends in a newline, opened from a reply link in the timeline details panel and in the Tasks sidebar's file page, in the installed Paseo web client. Every checked line number must sit level with its own source line, and a drag down the numbers must select exactly those lines. `BP_GUTTER_PLUGIN_REF=<commit>` installs that commit's plugin instead. Needs Google Chrome. |
| `lane-audit.test.ts` | The same oracle comparison on any daemon given by `BP_LANE_AUDIT_HOST`, for a copy of real data (below). Skipped without it. |
| `footer-layout.test.ts` | The reply footer against Paseo 0.17.5+'s own turn footer in the installed app's real web client (`app-dist`, driven by Chrome through playwright-core), with this checkout of the plugin and the test provider in `footer-provider/`. Each turn shape that once left the two footers 36pt apart or pressed them together is measured on the page: the host footer must sit 4pt under the reply footer, a row that stays after a reply must sit between them, and the web-only measured correction (`client/components/host-footer-gap.ts`) must have done no work, since phones rely on the model alone. `BP_FOOTER_PLUGIN_REF=<commit>` installs that commit's plugin instead, to show the test fails on code it guards. Needs Paseo 0.17.5+ and Google Chrome. |
| `todo-row-gap.test.ts` | Todo updates among a turn's folded rows in the same real web client, with the same test provider: a failed read, a question, three todo updates with hidden reads between them (the first split three ways by Paseo), the final checklist, a failed command and the reply must each sit 4pt from the next, and a checklist above a Codex rule must keep 12pt. `BP_FOOTER_PLUGIN_REF=<commit>` installs that commit's plugin instead. Needs Paseo 0.17.5+ and Google Chrome. |
| `footer-audit.test.ts` | On a copy of real data given by `BP_FOOTER_AUDIT_HOST`: for each provider (`BP_FOOTER_AUDIT_PROVIDERS`, `BP_FOOTER_AUDIT_AGENTS` per provider) and timeline level, what the host lays out right after each footered reply, which decides whether Paseo 0.17.5's turn footer is pulled up under it. Skipped without it. Copy `agents.providers` from `~/.paseo/config.json` into the private config, or custom providers (Grok, omp) list nothing. |

`helpers/lane-oracle.ts` works out each agent's lane from the daemon's raw
records only. Keep it independent of `client/tasks/data`: a test that compares
the board with its own logic proves nothing.

## Auditing a copy of real data

Never point the audit at the daily daemon: the board reads parents and lists
by id, and loading a stored agent bumps its `updatedAt`. Copy the records to a
private home instead:

```bash
H=/tmp/bp-lane-audit/home
mkdir -p "$H" && rsync -a ~/.paseo/agents ~/.paseo/projects "$H"/
echo '{ "version": 1, "daemon": { "listen": "127.0.0.1:6918", "mcp": { "injectIntoAgents": false } } }' > "$H/config.json"
env -u PASEO_AGENT_ID -u PASEO_AGENT_CWD paseo daemon start --home "$H"
BP_LANE_AUDIT_HOST=127.0.0.1:6918 npx vitest run -c vitest.integration.config.ts test/integration/lane-audit.test.ts
env -u PASEO_AGENT_ID -u PASEO_AGENT_CWD paseo daemon stop --home "$H" && rm -rf /tmp/bp-lane-audit
```

Read and unread marks, the turn ledger and provider subagents come from the
plugin server, which the private daemons do not run; those are covered by the
unit tests.
