# Better Paseo releases and contributions

I share development updates as **@tlittlefan** on X and publish [Better Paseo](https://github.com/RoundRedDot/better-paseo) as [luoph](https://github.com/luoph) on GitHub. My company hosts the open-source plugin under its GitHub organization, **RoundRedDot**.

[Download the complete offline record (HTML, 8.8 MiB)](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-records.html) · Snapshot of December 23, 2026

## From preview to marketplace

I submit updates to the Paseo plugin registry from [RoundRedDot/plugins](https://github.com/RoundRedDot/plugins). For these two versions, the upstream project merged a follow-up pull request under **paseo-bot**. Each follow-up names **luoph** and references my original submission.

| Version | Preview on X | My submission | Upstream merge and marketplace announcement |
| --- | --- | --- | --- |
| [1.9.0](https://github.com/RoundRedDot/better-paseo/releases/tag/1.9.0) | Dec 13 | [#5595](https://github.com/getpaseo/plugins/pull/5595) | [#5808](https://github.com/getpaseo/plugins/pull/5808) · Dec 15 |
| [1.10.0](https://github.com/RoundRedDot/better-paseo/releases/tag/1.10.0) | Dec 16 | [#6489](https://github.com/getpaseo/plugins/pull/6489) | [#6859](https://github.com/getpaseo/plugins/pull/6859) · Dec 23 |

The December 16 preview showed files opening alongside a conversation. I published the [1.10.0 release notes](https://github.com/RoundRedDot/better-paseo/releases/tag/1.10.0) on December 19 (UTC). On December 23, I quoted the preview to tell users they could install the update from the marketplace.

### December 16 preview and December 23 announcement

<a href="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-preview.png"><img width="280" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-preview.png" alt="Dec 16 · Better Paseo 1.10.0 feature preview"></a>
<a href="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-release.png"><img width="280" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-release.png" alt="Dec 23 · Better Paseo 1.10.0 launch, quoting the Dec 16 preview"></a>

These screenshots show my signed-in profile on December 23. Select an image to see the original.

<details>
<summary>December 18 contribution post (two screenshots) and December 15 release announcement</summary>

The December 18 post reports 42 commits at that time. The table below uses a later snapshot. The December 15 screenshot shows the announcement with unloaded media in the quoted post.

<a href="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-pr.png"><img width="280" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-pr.png" alt="Dec 18 · Paseo contributions, part 1. The post reports 42 commits at the time. The Dec 23 audit below uses a later snapshot."></a>
<a href="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-pr2.png"><img width="280" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-pr2.png" alt="Dec 18 · Same post, part 2. Plugin features and installation instructions."></a>
<a href="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-v19.png"><img width="280" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/contrib-20261223-v19.png" alt="Dec 15 · Better Paseo 1.9.0 release. Quoted media did not load."></a>

</details>

## Project records

On December 23, Better Paseo ranked first on [Paseo’s all-time plugin chart](https://paseo.sh/plugins?window=all#most-installed) with 16,341 installs. The live chart changes over time and counts installations, not unique users.

I opened [145 pull requests in getpaseo/paseo](https://github.com/getpaseo/paseo/pulls?q=is%3Apr+author%3Aluoph). The snapshot links 43 original proposals to 45 distinct credited merges. Eight merged directly. Another 37 merges retained co-author credit, 36 under luoph and one under my earlier account, lukeRRD. A contribution can include tests, design or diagnosis. For example, #7556 contributed to three merges, while #11390 credited the diagnosis in #7186 and used a different implementation.

The groups reflect the original pull request status on December 23. Dates are creation dates in UTC.

<details>
<summary>Directly merged · 8</summary>

| Date | Original PR | Subject | Outcome or credit |
| --- | --- | --- | --- |
| 2026-12-02 | [#11697](https://github.com/getpaseo/paseo/pull/11697) | fix(omp): show the question and chosen option for HTML-form asks | Direct merge · [7bfdbbad2c](https://github.com/getpaseo/paseo/commit/7bfdbbad2c91333e2cf17b57367245bc1d0d97ec) · luoph |
| 2026-11-26 | [#10953](https://github.com/getpaseo/paseo/pull/10953) | fix(antigravity): remove the account usage source | Direct merge · [39410ae7d0](https://github.com/getpaseo/paseo/commit/39410ae7d0298dc47c88cc8ac6174cb89a78f273) · luoph |
| 2026-11-26 | [#10868](https://github.com/getpaseo/paseo/pull/10868) | fix(antigravity): preserve live updates after session restore | Direct merge · [816ba5dcee](https://github.com/getpaseo/paseo/commit/816ba5dcee6500413f3dd1b981b966e9791cd604) · luoph |
| 2026-11-25 | [#10835](https://github.com/getpaseo/paseo/pull/10835) | fix(acp): keep web search queries and results | Direct merge · [7f94f5662c](https://github.com/getpaseo/paseo/commit/7f94f5662cb0dd13f3702cd8691fb0e238c6c91f) · luoph |
| 2026-11-19 | [#10232](https://github.com/getpaseo/paseo/pull/10232) | feat(antigravity): show account usage | Direct merge · [1972864b19](https://github.com/getpaseo/paseo/commit/1972864b1923a563aa78eab3a03bec92f8908d5f) · luoph |
| 2026-11-12 | [#9456](https://github.com/getpaseo/paseo/pull/9456) | fix(acp): hide provider-marked prompts from history | Direct merge · [68de36149c](https://github.com/getpaseo/paseo/commit/68de36149cb75e9cdd6623dc69f55c16e2e5186c) · luoph |
| 2026-10-28 | [#8083](https://github.com/getpaseo/paseo/pull/8083) | fix(agents): clear stale error attention when a new turn starts | Direct merge · [d2cc18b3a1](https://github.com/getpaseo/paseo/commit/d2cc18b3a1f91aa81b2043e272566757536ef7bb) · luoph |
| 2026-10-15 | [#7006](https://github.com/getpaseo/paseo/pull/7006) | fix(app): hold back a closing code fence while it is still being typed | Direct merge · [eae885fba4](https://github.com/getpaseo/paseo/commit/eae885fba47ca4900ad655f2e691d7eedbf4e5a1) · luoph |

</details>

<details>
<summary>Open · 92</summary>

| Date | Original PR | Subject | Outcome or credit |
| --- | --- | --- | --- |
| 2026-12-19 | [#13997](https://github.com/getpaseo/paseo/pull/13997) | feat(plugins): allow plugin screens to opt out of bottom safe-area padding |  |
| 2026-12-18 | [#13891](https://github.com/getpaseo/paseo/pull/13891) | feat(hosts): add Mac family host icons and model-specific auto-detection |  |
| 2026-12-18 | [#13842](https://github.com/getpaseo/paseo/pull/13842) | feat(settings): group file types with the same panel choices |  |
| 2026-12-17 | [#13713](https://github.com/getpaseo/paseo/pull/13713) | feat(plugin): let plugins mark agents read and unread |  |
| 2026-12-17 | [#13698](https://github.com/getpaseo/paseo/pull/13698) | Let plugin screens select a host using the header picker’s routing |  |
| 2026-12-15 | [#13458](https://github.com/getpaseo/paseo/pull/13458) | feat(plugin): expose local daemon status to client plugins |  |
| 2026-12-15 | [#13446](https://github.com/getpaseo/paseo/pull/13446) | feat(plugins): let timeline links open beside the conversation |  |
| 2026-12-13 | [#13158](https://github.com/getpaseo/paseo/pull/13158) | fix(images): preserve provider bytes and let local agents attach reply images |  |
| 2026-12-12 | [#13079](https://github.com/getpaseo/paseo/pull/13079) | Let plugins customize the AgentChat preview header |  |
| 2026-12-11 | [#13007](https://github.com/getpaseo/paseo/pull/13007) | feat(plugin): expose useTimelineScroll for sticky controls in timeline renderers |  |
| 2026-12-11 | [#12971](https://github.com/getpaseo/paseo/pull/12971) | Allow plugin surfaces to call RPCs on an explicit host |  |
| 2026-12-10 | [#12889](https://github.com/getpaseo/paseo/pull/12889) | Expose active host connections to plugins |  |
| 2026-12-10 | [#12864](https://github.com/getpaseo/paseo/pull/12864) | feat(plugins): expose each host's resolved appearance through useHosts |  |
| 2026-12-04 | [#12022](https://github.com/getpaseo/paseo/pull/12022) | fix: reconcile stranded provider subagent states from history |  |
| 2026-12-03 | [#11914](https://github.com/getpaseo/paseo/pull/11914) | perf(app): eliminate Android MaskedView shimmer layers and 60fps ProgressBar repaints |  |
| 2026-12-03 | [#11913](https://github.com/getpaseo/paseo/pull/11913) | perf(app): eliminate Android chat scroll offscreen layers and long Markdown draw stalls |  |
| 2026-12-03 | [#11912](https://github.com/getpaseo/paseo/pull/11912) | perf(app): avoid idle Reanimated shadow-tree cloning on docked sidebars and draggable list rows |  |
| 2026-12-03 | [#11857](https://github.com/getpaseo/paseo/pull/11857) | Expose parent claims for child tool requests |  |
| 2026-11-30 | [#11396](https://github.com/getpaseo/paseo/pull/11396) | fix(plugins): expose todo activity indexes to transformers |  |
| 2026-11-29 | [#11298](https://github.com/getpaseo/paseo/pull/11298) | feat(app): let users choose a saved host connection |  |
| 2026-11-27 | [#11010](https://github.com/getpaseo/paseo/pull/11010) | fix(markdown): centre iOS inline images on the surrounding text |  |
| 2026-11-27 | [#11008](https://github.com/getpaseo/paseo/pull/11008) | fix(markdown): stop iOS from quitting on a long press on a link with an image |  |
| 2026-11-26 | [#10886](https://github.com/getpaseo/paseo/pull/10886) | Reuse one agy process for Antigravity session lists |  |
| 2026-11-26 | [#10877](https://github.com/getpaseo/paseo/pull/10877) | Fix Copy resume command for built-in Antigravity |  |
| 2026-11-26 | [#10874](https://github.com/getpaseo/paseo/pull/10874) | fix(antigravity): show orchestrator handoffs in the timeline |  |
| 2026-11-25 | [#10839](https://github.com/getpaseo/paseo/pull/10839) | fix(server): map OpenCode websearch as a web search with results |  |
| 2026-11-25 | [#10823](https://github.com/getpaseo/paseo/pull/10823) | fix(server): keep Codex web search results | Via [#12246](https://github.com/getpaseo/paseo/pull/12246) · [a0adafb320](https://github.com/getpaseo/paseo/commit/a0adafb32027129bddc89ae765bbb6721ff36645) · luoph |
| 2026-11-25 | [#10770](https://github.com/getpaseo/paseo/pull/10770) | fix(codex): show subagent model and reasoning effort |  |
| 2026-11-25 | [#10768](https://github.com/getpaseo/paseo/pull/10768) | fix(codex): preserve Paseo parent identity in agent shells | Via [#11516](https://github.com/getpaseo/paseo/pull/11516) · [cdd42fb438](https://github.com/getpaseo/paseo/commit/cdd42fb438ffb3eeefbee47447ad8ac8134bb6d0) · luoph |
| 2026-11-24 | [#10705](https://github.com/getpaseo/paseo/pull/10705) | feat(plugin): let timeline renderers open links in the workspace browser |  |
| 2026-11-24 | [#10682](https://github.com/getpaseo/paseo/pull/10682) | fix(app): keep plugin settings visible above iOS keyboard |  |
| 2026-11-23 | [#10625](https://github.com/getpaseo/paseo/pull/10625) | feat(codex): accept shell\_tool, apps and plugins feature switches |  |
| 2026-11-21 | [#10411](https://github.com/getpaseo/paseo/pull/10411) | feat(agents): support explicit archive scope |  |
| 2026-11-21 | [#10394](https://github.com/getpaseo/paseo/pull/10394) | feat: add fail-closed tool-free agent sessions |  |
| 2026-11-19 | [#10230](https://github.com/getpaseo/paseo/pull/10230) | fix: scope plugin button menus to the initiating view |  |
| 2026-11-19 | [#10215](https://github.com/getpaseo/paseo/pull/10215) | fix(app): close tooltip when pressing a menu trigger | Via [#12280](https://github.com/getpaseo/paseo/pull/12280) · [e53f01dc96](https://github.com/getpaseo/paseo/commit/e53f01dc96869c1da89f4ff935eef03ef1d00cbb) · luoph |
| 2026-11-19 | [#10205](https://github.com/getpaseo/paseo/pull/10205) | fix(app): drag native sidebars by moving the edge, not the layout width |  |
| 2026-11-18 | [#10088](https://github.com/getpaseo/paseo/pull/10088) | feat: show model switches in agent timelines |  |
| 2026-11-18 | [#10080](https://github.com/getpaseo/paseo/pull/10080) | fix: report verified simple wrapper targets |  |
| 2026-11-18 | [#10075](https://github.com/getpaseo/paseo/pull/10075) | fix(opencode): report shared server version in diagnostics |  |
| 2026-11-17 | [#9960](https://github.com/getpaseo/paseo/pull/9960) | feat(plugins): show a manifest icon for plugins installed outside the directory |  |
| 2026-11-16 | [#9886](https://github.com/getpaseo/paseo/pull/9886) | fix(acp): track Grok background wake turns |  |
| 2026-11-16 | [#9844](https://github.com/getpaseo/paseo/pull/9844) | fix(server): stop injecting markdown rules between Codex messages | Via [#12429](https://github.com/getpaseo/paseo/pull/12429) · [ee7feccf4b](https://github.com/getpaseo/paseo/commit/ee7feccf4bf94213d31bef9b454a04eb690b382b) · luoph |
| 2026-11-16 | [#9843](https://github.com/getpaseo/paseo/pull/9843) | fix(plugins): keep sheet viewport stable during Android drag |  |
| 2026-11-16 | [#9831](https://github.com/getpaseo/paseo/pull/9831) | fix: preserve image messages across clients and reloads |  |
| 2026-11-16 | [#9830](https://github.com/getpaseo/paseo/pull/9830) | feat: sync workspace and tab ordering across clients |  |
| 2026-11-16 | [#9829](https://github.com/getpaseo/paseo/pull/9829) | fix(app): use tablet layout on Android foldables |  |
| 2026-11-15 | [#9802](https://github.com/getpaseo/paseo/pull/9802) | feat(plugins): show plugin-provided update indicators |  |
| 2026-11-13 | [#9564](https://github.com/getpaseo/paseo/pull/9564) | fix(server): keep idle agents out of error when their runtime exits during shutdown |  |
| 2026-11-12 | [#9457](https://github.com/getpaseo/paseo/pull/9457) | perf(app): reduce sidebar resize rerenders |  |
| 2026-11-11 | [#9377](https://github.com/getpaseo/paseo/pull/9377) | feat(plugins): select files for Git installations |  |
| 2026-11-11 | [#9367](https://github.com/getpaseo/paseo/pull/9367) | feat(plugins): support content-sized dialogs |  |
| 2026-11-09 | [#9165](https://github.com/getpaseo/paseo/pull/9165) | perf(chat): skip the markdown height measurement on native |  |
| 2026-11-09 | [#9164](https://github.com/getpaseo/paseo/pull/9164) | fix(plugins): retry a failed plugin screen once |  |
| 2026-11-09 | [#9163](https://github.com/getpaseo/paseo/pull/9163) | perf(app): keep three workspaces warm on a tablet-sized screen |  |
| 2026-11-09 | [#9157](https://github.com/getpaseo/paseo/pull/9157) | feature(providers): allow custom provider icons |  |
| 2026-11-09 | [#9152](https://github.com/getpaseo/paseo/pull/9152) | fix(app): request the panel's peak refresh rate on ColorOS |  |
| 2026-11-08 | [#9093](https://github.com/getpaseo/paseo/pull/9093) | Expose Mermaid diagram styling to plugins |  |
| 2026-11-04 | [#8777](https://github.com/getpaseo/paseo/pull/8777) | fix(app): attach large clipboard pastes as text files |  |
| 2026-11-02 | [#8520](https://github.com/getpaseo/paseo/pull/8520) | Improve home card layout on narrow panes |  |
| 2026-10-31 | [#8356](https://github.com/getpaseo/paseo/pull/8356) | fix: show Git plugin release tags in website and app gallery |  |
| 2026-10-31 | [#8351](https://github.com/getpaseo/paseo/pull/8351) | fix(app): keep floating header opaque | Via [#12471](https://github.com/getpaseo/paseo/pull/12471) · [9f9295fc7b](https://github.com/getpaseo/paseo/commit/9f9295fc7b13c79d0e88e11aed79ed2f70457ff9) · luoph |
| 2026-10-30 | [#8291](https://github.com/getpaseo/paseo/pull/8291) | feat(plugin): allow screens to update their header title |  |
| 2026-10-28 | [#8122](https://github.com/getpaseo/paseo/pull/8122) | feat(client): expose agent deletion to SDK consumers and plugins |  |
| 2026-10-26 | [#7927](https://github.com/getpaseo/paseo/pull/7927) | fix(app): restore image and file attachments after rewind | Via [#11467](https://github.com/getpaseo/paseo/pull/11467) · [b07e8b22cf](https://github.com/getpaseo/paseo/commit/b07e8b22cf2bf14a8bc4c5808b226fec071f52e0) · luoph |
| 2026-10-26 | [#7925](https://github.com/getpaseo/paseo/pull/7925) | fix(app): hide the timeline scrollbar when idle |  |
| 2026-10-26 | [#7913](https://github.com/getpaseo/paseo/pull/7913) | fix(app): show running subagents before finished history |  |
| 2026-10-26 | [#7906](https://github.com/getpaseo/paseo/pull/7906) | fix(app): fade the backdrop of native tablet dialogs |  |
| 2026-10-24 | [#7802](https://github.com/getpaseo/paseo/pull/7802) | feat(ios): select paragraphs and list items on double tap |  |
| 2026-10-24 | [#7776](https://github.com/getpaseo/paseo/pull/7776) | fix(app): add visible tablet resize sliders and shared settings width |  |
| 2026-10-22 | [#7654](https://github.com/getpaseo/paseo/pull/7654) | feat(plugin): let a plugin screen add buttons to its header |  |
| 2026-10-22 | [#7647](https://github.com/getpaseo/paseo/pull/7647) | feat(cli): add \`paseo agent mark-read\` to clear an agent's attention |  |
| 2026-10-22 | [#7628](https://github.com/getpaseo/paseo/pull/7628) | perf(app): keep replica cache sync range when trimming long timelines |  |
| 2026-10-22 | [#7624](https://github.com/getpaseo/paseo/pull/7624) | perf(app): open plugin timelines from the last catalog |  |
| 2026-10-22 | [#7620](https://github.com/getpaseo/paseo/pull/7620) | fix(app): hold timeline rows until plugin transformers exist |  |
| 2026-10-21 | [#7539](https://github.com/getpaseo/paseo/pull/7539) | fix(app): keep selected tablet tabs readable and reveal full titles |  |
| 2026-10-20 | [#7482](https://github.com/getpaseo/paseo/pull/7482) | feat(client): expose workspace label definitions and project icons |  |
| 2026-10-20 | [#7467](https://github.com/getpaseo/paseo/pull/7467) | fix(android): default interface, content, and code text to 13px |  |
| 2026-10-20 | [#7462](https://github.com/getpaseo/paseo/pull/7462) | feat(plugin): expose host fork menu for transformed replies |  |
| 2026-10-19 | [#7385](https://github.com/getpaseo/paseo/pull/7385) | fix(app): give workspace tabs the unused width of their rail |  |
| 2026-10-18 | [#7318](https://github.com/getpaseo/paseo/pull/7318) | feat(plugin): let timeline renderers open files in the native file pane |  |
| 2026-10-18 | [#7289](https://github.com/getpaseo/paseo/pull/7289) | fix(android): bundle monospace fonts to bypass system alias replacement |  |
| 2026-10-15 | [#7015](https://github.com/getpaseo/paseo/pull/7015) | fix(acp): bridge native Grok and Cursor question requests |  |
| 2026-10-15 | [#7014](https://github.com/getpaseo/paseo/pull/7014) | fix(providers): preserve structured question timeline data |  |
| 2026-10-15 | [#7000](https://github.com/getpaseo/paseo/pull/7000) | feat(server): expose persisted timing for completed agent turns |  |
| 2026-10-13 | [#6809](https://github.com/getpaseo/paseo/pull/6809) | feat(claude): show the Task prompt on expanded subagent cards |  |
| 2026-10-13 | [#6773](https://github.com/getpaseo/paseo/pull/6773) | feat(app): scrub the chat outline from the left edge on touch devices |  |
| 2026-10-13 | [#6762](https://github.com/getpaseo/paseo/pull/6762) | perf(server): omit async question logs from agent snapshots |  |
| 2026-10-12 | [#6699](https://github.com/getpaseo/paseo/pull/6699) | fix(app): preserve tool row arrival timestamps during lifecycle updates |  |
| 2026-10-12 | [#6677](https://github.com/getpaseo/paseo/pull/6677) | feat(plugin): expose the host rewind menu to plugins that replace prompts |  |
| 2026-10-11 | [#6602](https://github.com/getpaseo/paseo/pull/6602) | fix(app): stack plugin-projected tool rows like native tool rows |  |
| 2026-10-11 | [#6601](https://github.com/getpaseo/paseo/pull/6601) | fix(server): lower classes in plugin client bundles for Hermes |  |

</details>

<details>
<summary>Closed · 45</summary>

| Date | Original PR | Subject | Outcome or credit |
| --- | --- | --- | --- |
| 2026-12-14 | [#13278](https://github.com/getpaseo/paseo/pull/13278) | fix(server): skip unchanged records in startup restart recovery | Via [#13385](https://github.com/getpaseo/paseo/pull/13385) · [6ce0bbaa24](https://github.com/getpaseo/paseo/commit/6ce0bbaa2481f229577d7f867191bf54eca223d7) · luoph |
| 2026-11-26 | [#10905](https://github.com/getpaseo/paseo/pull/10905) | Report Antigravity ACP executor failures as failed turns | Via [#10885](https://github.com/getpaseo/paseo/pull/10885) · [748972b982](https://github.com/getpaseo/paseo/commit/748972b98209b293248ca344210a0fe9066b8408) · luoph |
| 2026-11-26 | [#10869](https://github.com/getpaseo/paseo/pull/10869) | fix(antigravity): retire sessions that ignore stop | Superseded by #11152 (not counted separately) |
| 2026-11-25 | [#10829](https://github.com/getpaseo/paseo/pull/10829) | fix(server): keep Claude WebSearch results | Via [#12298](https://github.com/getpaseo/paseo/pull/12298) · [e7bb078c3a](https://github.com/getpaseo/paseo/commit/e7bb078c3a4aeb22418ae659cf83e97ebfab6b28) · luoph |
| 2026-11-25 | [#10826](https://github.com/getpaseo/paseo/pull/10826) | fix(server): keep Oh My Pi web search sources | Via [#12245](https://github.com/getpaseo/paseo/pull/12245) · [4b90244cb4](https://github.com/getpaseo/paseo/commit/4b90244cb466d8708f0937bad3dfa5026fec5b9d) · luoph |
| 2026-11-23 | [#10571](https://github.com/getpaseo/paseo/pull/10571) | feat: add opt-in plugin math rendering | Overlapping proposal, see #11966 (not counted separately) |
| 2026-11-16 | [#9921](https://github.com/getpaseo/paseo/pull/9921) | fix(server): move updatedAt when archiving an agent that is only in storage | Via [#9926](https://github.com/getpaseo/paseo/pull/9926) · [ce09360241](https://github.com/getpaseo/paseo/commit/ce09360241c5f87d014100ff6b9bb613d2ea9c7e) · luoph |
| 2026-11-14 | [#9700](https://github.com/getpaseo/paseo/pull/9700) | feat(plugins): add agent timeline footer contributions | Via [#12336](https://github.com/getpaseo/paseo/pull/12336) · [a433a6ebb9](https://github.com/getpaseo/paseo/commit/a433a6ebb9e10ca1e1cfa8c1aca72333970eefe7) · luoph |
| 2026-11-13 | [#9578](https://github.com/getpaseo/paseo/pull/9578) | fix(server): clear attention without resuming closed agents | Via [#9737](https://github.com/getpaseo/paseo/pull/9737) · [5b1baa0e72](https://github.com/getpaseo/paseo/commit/5b1baa0e720e389b8b57e387239d9390b80e799c) · luoph |
| 2026-11-07 | [#8986](https://github.com/getpaseo/paseo/pull/8986) | fix(app): prevent Android rotation stalls from status ring animations | Diagnosis acknowledged by #11456 (not counted separately) |
| 2026-11-07 | [#8980](https://github.com/getpaseo/paseo/pull/8980) | fix(chat): preserve scroll offset when enabling virtualization | Via [#9664](https://github.com/getpaseo/paseo/pull/9664) · [0e0ebc7c9e](https://github.com/getpaseo/paseo/commit/0e0ebc7c9e4a9c7eaebbe1ebccd73fb9e8eb418e) · luoph |
| 2026-11-06 | [#8921](https://github.com/getpaseo/paseo/pull/8921) | fix(app): keep Mermaid controls usable in inline previews | Via [#8932](https://github.com/getpaseo/paseo/pull/8932) · [ea30d2616a](https://github.com/getpaseo/paseo/commit/ea30d2616a6ea1ad51447cde6e2fc6da4904fe21) · luoph |
| 2026-11-05 | [#8833](https://github.com/getpaseo/paseo/pull/8833) | fix(server): retain archived parent provenance on detach | Via [#8903](https://github.com/getpaseo/paseo/pull/8903) · [1a626230d9](https://github.com/getpaseo/paseo/commit/1a626230d96e3bbc91b207c23cf84645bff31ff3) · luoph |
| 2026-11-03 | [#8660](https://github.com/getpaseo/paseo/pull/8660) | fix(omp): suppress repeated mount notices | Via [#8669](https://github.com/getpaseo/paseo/pull/8669) · [75ddcaad20](https://github.com/getpaseo/paseo/commit/75ddcaad2079ba2f45c3953128992abb659af782) · luoph |
| 2026-11-03 | [#8650](https://github.com/getpaseo/paseo/pull/8650) | fix(app): virtualize chat turns that exceed the mounted window | Via [#8661](https://github.com/getpaseo/paseo/pull/8661) · [44d1d6ab29](https://github.com/getpaseo/paseo/commit/44d1d6ab298da51cd951be0f721ed3b9276b721e) · luoph |
| 2026-11-03 | [#8649](https://github.com/getpaseo/paseo/pull/8649) | fix(app): virtualize chat turns that exceed the mounted window | Resubmitted as #8650, counted once (not counted separately) |
| 2026-11-01 | [#8471](https://github.com/getpaseo/paseo/pull/8471) | Expose the project icon renderer to plugins | Superseded by #12883 (not counted separately) |
| 2026-10-30 | [#8293](https://github.com/getpaseo/paseo/pull/8293) | build(android): shrink release code and resources | Via [#13167](https://github.com/getpaseo/paseo/pull/13167) · [a2003ee146](https://github.com/getpaseo/paseo/commit/a2003ee14621fab051f2782893a45548ed2a0e83) · luoph |
| 2026-10-30 | [#8269](https://github.com/getpaseo/paseo/pull/8269) | fix(server): skip provider restart when a session-open plugin changes nothing | Acknowledged in #10106 (not counted separately) |
| 2026-10-27 | [#8023](https://github.com/getpaseo/paseo/pull/8023) | fix(server): forward a created agent's current state, not its pre-prompt copy | Via [#8396](https://github.com/getpaseo/paseo/pull/8396) · [caf9300358](https://github.com/getpaseo/paseo/commit/caf9300358ea40a7adf5c888d1b2f5a3cc8bc4c9) · luoph |
| 2026-10-27 | [#8007](https://github.com/getpaseo/paseo/pull/8007) | feat(sdk): expose disposable internal agents for plugin helpers | Workflow covered by #8683 (not counted separately) |
| 2026-10-25 | [#7861](https://github.com/getpaseo/paseo/pull/7861) | fix(cursor): share provider catalogs across workspaces | Diagnosis acknowledged, see #10992 (not counted separately) |
| 2026-10-24 | [#7807](https://github.com/getpaseo/paseo/pull/7807) | feat(app): enrich and reorder mobile workspace tabs | No confirmed successor (not counted separately) |
| 2026-10-24 | [#7774](https://github.com/getpaseo/paseo/pull/7774) | fix(app): preserve unchanged agent feature references | Already handled on main (not counted separately) |
| 2026-10-23 | [#7714](https://github.com/getpaseo/paseo/pull/7714) | fix(claude): keep a resumed subagent on its row after the session reopens | Via [#8408](https://github.com/getpaseo/paseo/pull/8408) · [86c60d367c](https://github.com/getpaseo/paseo/commit/86c60d367c9dcc2edbfee29a06ee49ab6b77f28f) · luoph |
| 2026-10-22 | [#7637](https://github.com/getpaseo/paseo/pull/7637) | fix(claude): fail a turn that Claude Code ends on an API error | Via [#8480](https://github.com/getpaseo/paseo/pull/8480) · [7efa14238d](https://github.com/getpaseo/paseo/commit/7efa14238d0d95e814fc68b82584ca1deab1a456) · luoph |
| 2026-10-22 | [#7629](https://github.com/getpaseo/paseo/pull/7629) | perf(relay): compress relay payloads before encryption | Related to #12114 and #12117 (not counted separately) |
| 2026-10-22 | [#7625](https://github.com/getpaseo/paseo/pull/7625) | perf(server): minify plugin client bundles | Via [#8076](https://github.com/getpaseo/paseo/pull/8076) · [abc23d7721](https://github.com/getpaseo/paseo/commit/abc23d77214f4bd690f67a45fe41a71e42aa97bc) · luoph |
| 2026-10-21 | [#7572](https://github.com/getpaseo/paseo/pull/7572) | perf(server): clone Git plugin sources without history blobs | Via [#11980](https://github.com/getpaseo/paseo/pull/11980) · [e31ee658c2](https://github.com/getpaseo/paseo/commit/e31ee658c24523ad18bb1cd4c66cc975b01ac57e) · luoph |
| 2026-10-21 | [#7571](https://github.com/getpaseo/paseo/pull/7571) | fix(app): keep useRevealedText on the plugin client/react-native alias | Via [#7780](https://github.com/getpaseo/paseo/pull/7780) · [f3d74b8575](https://github.com/getpaseo/paseo/commit/f3d74b85759150bffc7a44ac40301d1cb280d66c) · luoph |
| 2026-10-21 | [#7556](https://github.com/getpaseo/paseo/pull/7556) | perf(app): cut idle repaints and streaming parse cost on Android | Via [#11587](https://github.com/getpaseo/paseo/pull/11587) · [87427c2aa1](https://github.com/getpaseo/paseo/commit/87427c2aa1fe9c3cace08b61a286aea2e7de997f) · luoph<br>Via [#11582](https://github.com/getpaseo/paseo/pull/11582) · [806214d285](https://github.com/getpaseo/paseo/commit/806214d28589a696e05d670a7d534be84d6d5ec7) · luoph<br>Via [#11474](https://github.com/getpaseo/paseo/pull/11474) · [c3c86b9d18](https://github.com/getpaseo/paseo/commit/c3c86b9d18825d00ecd1b4f22ff776a901309cd7) · luoph |
| 2026-10-21 | [#7543](https://github.com/getpaseo/paseo/pull/7543) | fix(app): stop a late update from an earlier turn relabelling the newest row | Via [#8010](https://github.com/getpaseo/paseo/pull/8010) · [ef58ace424](https://github.com/getpaseo/paseo/commit/ef58ace424089c220b6d42bd618234a2159e3db3) · luoph |
| 2026-10-20 | [#7495](https://github.com/getpaseo/paseo/pull/7495) | fix(plugins): preserve agent message provenance in timeline transforms | Via [#8492](https://github.com/getpaseo/paseo/pull/8492) · [da8d58bfee](https://github.com/getpaseo/paseo/commit/da8d58bfee5279369c1a733cf5cf4ddc3bd56bb8) · luoph |
| 2026-10-20 | [#7491](https://github.com/getpaseo/paseo/pull/7491) | fix(android): align native integrations with locked dependency APIs | Already addressed by #7476 (not counted separately) |
| 2026-10-18 | [#7287](https://github.com/getpaseo/paseo/pull/7287) | fix(android): restore image picker after Activity recreation | Via [#7546](https://github.com/getpaseo/paseo/pull/7546) · [5d70bf0645](https://github.com/getpaseo/paseo/commit/5d70bf064548e22c4bcedbc4c701fb0f8fac94c0) · luoph |
| 2026-10-17 | [#7186](https://github.com/getpaseo/paseo/pull/7186) | perf(app): count replica row bytes with the native encoder | Via [#11390](https://github.com/getpaseo/paseo/pull/11390) · [977049557a](https://github.com/getpaseo/paseo/commit/977049557ab5d9eae53d7157f4c0f437b1ba8890) · luoph |
| 2026-10-16 | [#7153](https://github.com/getpaseo/paseo/pull/7153) | fix(app): use tablet layout on Android foldables | Moved to #9829 (not counted separately) |
| 2026-10-15 | [#6972](https://github.com/getpaseo/paseo/pull/6972) | fix(app): let Escape close an open popover before it interrupts the agent | Via [#7110](https://github.com/getpaseo/paseo/pull/7110) · [5acfbb3777](https://github.com/getpaseo/paseo/commit/5acfbb3777d7fbac634f4ed83aefed56fb49cb8f) · luoph |
| 2026-10-12 | [#6738](https://github.com/getpaseo/paseo/pull/6738) | fix(android): keep inverted timeline still during text selection | Via [#7131](https://github.com/getpaseo/paseo/pull/7131) · [48b310c8a2](https://github.com/getpaseo/paseo/commit/48b310c8a281889ca542be52d034b5f91060bb6f) · luoph |
| 2026-10-12 | [#6737](https://github.com/getpaseo/paseo/pull/6737) | feat: sync workspace and tab ordering across clients | Moved to #9830 (not counted separately) |
| 2026-10-12 | [#6736](https://github.com/getpaseo/paseo/pull/6736) | fix: preserve image messages across clients and reloads | Moved to #9831 (not counted separately) |
| 2026-10-12 | [#6732](https://github.com/getpaseo/paseo/pull/6732) | perf(plugins): skip client bundles the app already holds in catalog fetches | Via [#8040](https://github.com/getpaseo/paseo/pull/8040) · [78f580f9e8](https://github.com/getpaseo/paseo/commit/78f580f9e8d28c1cc9da2945d833e283fe61f374) · luoph |
| 2026-10-12 | [#6731](https://github.com/getpaseo/paseo/pull/6731) | fix(app): keep installed plugins across a host disconnect | Via [#8105](https://github.com/getpaseo/paseo/pull/8105) · [8e7e8cce21](https://github.com/getpaseo/paseo/commit/8e7e8cce21bc8fa0b92b36001d3aaf14a387c429) · luoph |
| 2026-10-12 | [#6700](https://github.com/getpaseo/paseo/pull/6700) | fix(app): keep an inverted Android timeline still when text is selected | Diagnosis acknowledged, #7131 counted under #6738 (not counted separately) |
| 2026-10-12 | [#6682](https://github.com/getpaseo/paseo/pull/6682) | fix(app): jump the chat outline to prompts a timeline plugin draws | Via [#6690](https://github.com/getpaseo/paseo/pull/6690) · [99e4b53aa0](https://github.com/getpaseo/paseo/commit/99e4b53aa093a9e1eb6569d69eeec863cc90aa6e) · lukeRRD |

</details>
