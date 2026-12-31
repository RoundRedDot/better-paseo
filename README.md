# Better Paseo

<img src="assets/icon.png" width="96" height="96" alt="Better Paseo icon: a lilac rounded square with three timeline nodes, the middle one lime, and white message bars">

**English** | [简体中文](README-zh.md)

![Better Paseo](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-cover-en.png)

A [Paseo](https://paseo.sh) plugin that redraws the chat timeline of every agent Paseo runs,
whichever provider is behind it (Claude Code, Codex, Oh My Pi and the rest): tool calls, reasoning,
replies, prompts, checklists and errors become compact, typed, syntax-aware rows that follow the
active Paseo theme. It adds a **Tasks** board that lays out agents from multiple hosts in lanes by state,
and it is drawn for the device in your hand: a phone gets a details drawer you can pinch and a
one-lane board you swipe through, a pad gets floating and side panels and a board with a details
sidebar or sheet. The performance section compares timeline performance against native Paseo, with full measurements in [Performance Benchmarks](docs/performance.md).

As of December 30, 2026, the [Better Paseo plugin page](https://paseo.sh/plugins/roundreddot/better-paseo) lists about 18,200 installs.

| Timeline · 62 s | Tasks board · 53 s |
| --- | --- |
| [![Play the timeline film: an iPhone reply opens its screenshots in the image viewer](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-timeline-phone.png)](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-timeline.mp4) | [![Play the Tasks film: live lanes on the iPad board](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-tasks-pad.png)](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-tasks.mp4) |

The timeline film follows one turn on iPhone from its plan to the reply, steps through the reply's screenshots, opens a linked file in the iPad details panel, and on the web shows a file link's size and actions and copies two selected table rows as a PNG. The Tasks film answers a question and opens a linked file from the iPad board, then switches lanes and approves a command on iPhone.

> Better Paseo is a fork of [ABorakati/beautiful-chat](https://github.com/ABorakati/beautiful-chat),
> continued from `42b61d8` (2026-09-23). It keeps Beautiful Chat's cards except the Eval, Ask,
> Task and approval cards, which current Paseo never feeds a plugin (see
> [Known Limitations](docs/limitations.md)). This README describes what the fork adds and how it performs.

> Both the Paseo app and daemon require version `>=0.20.0`. Run `paseo plugin install roundreddot/better-paseo` to install the reviewed marketplace release. This README describes the `main` branch, and the marketplace release may lag behind it. See [Installation Guide](docs/install.md) for marketplace updates and Git branch tracking.

## What’s new in 1.12.0

Reduced stutter on Android and iOS when scrolling up through long chats, back down to the latest message or through task lanes.

- **Performance** · Simulated iOS scrolling triggered 91.7% fewer settings reads. In a 500-card board benchmark, title filtering took 32.8% less computation time.
- Choose Traditional Chinese, Japanese or Korean, or follow Paseo’s language.
- Stop remote tasks from the board. Shared boards now track permission changes and handle stale or disappearing cards more reliably.
- Desktop sidebars can open wider. Quotes stay in the current pane, and Paseo 0.23 opens web links beside the main chat.
- Antigravity quota failures move to Review. Questions remain visible in compact mode, and multiline answer fields can be resized.
- Open illustrated release notes from desktop board notifications.

### Link and shortcut fixes

- Long-press a web link in a reply on mobile to copy its address. ([#153](https://github.com/RoundRedDot/better-paseo/pull/153) BY [@bowenshi-ai](https://github.com/bowenshi-ai))
- Select an image path on a remote host to preview it in the client. ([#156](https://github.com/RoundRedDot/better-paseo/pull/156) BY [@yJader](https://github.com/yJader))
- Workspace video links open in Paseo’s file panel. ([#157](https://github.com/RoundRedDot/better-paseo/pull/157) BY [@cmjang](https://github.com/cmjang))
- Markdown reference links now work when the definition is in a different block. ([#155](https://github.com/RoundRedDot/better-paseo/pull/155) BY [@akashiceth](https://github.com/akashiceth))
- With block details off, file links open in the system’s default app. ([#161](https://github.com/RoundRedDot/better-paseo/pull/161) BY [@LeaWron](https://github.com/LeaWron))
- Board shortcuts no longer fire while a chat control or input has focus. ([#165](https://github.com/RoundRedDot/better-paseo/pull/165) BY [@lawzava](https://github.com/lawzava))

Requires Paseo app and daemon 0.20.0 or later.

## Highlights

- **Made for phones and pads.** A tap on a row opens it in a bottom drawer on a phone, where two
  fingers set the text size, and in a floating or side panel on a pad. The Tasks board shows one
  lane at a time on a phone and lanes with a details sidebar, panel or sheet on a pad. See
  [Phones and pads](#phones-and-pads).

- **Measured performance.** Against Paseo 0.18.2, 220 serial Web and iOS replays (five runs per cell) show 88% less Web main-thread time on the long reply, 18.984 seconds down to 2.221. History replay is higher with the plugin, against a no-plugin baseline that is bimodal. Details in [Performance](#performance) and [full benchmarks](docs/performance.md).

- **Agent steps at three levels.** **Standard**, the default, folds a turn's reads,
  edits, writes and commands into one work card; **Detailed** gives every call a collapsed 26pt row with a
  typed summary that stays open or closed across completion, history and remounts; **Simple**
  keeps only the conversation and its results. See [Agent steps](#agent-steps).
- **An icon for every tool.** Shell rows draw the program they run (101 icons for 209 programs,
  from `python` to `kubectl`), MCP rows the service they call (75 services, from Linear to Feishu)
  and other calls their kind. See [Tool icons](#tool-icons).
- **Block details.** Read any tool, thought, checklist or code block in a panel, step through the
  turn's blocks from its header, and follow a streaming block's tail. See
  [Block details](#block-details).
- **Block-by-block streaming replies.** Finished Markdown blocks are cached while growing code and
  tables are repaired.
- **Tasks board.** Agents from selected hosts by state (waiting, running, to review, done and
  archived), with Paseo's label colours and project icons, Stop, Mark as read, Archive and
  permission buttons on the card, and a details view with the running turn's clock and tokens, the
  first prompt, the last reply, subtasks and usage. See [Tasks board](#tasks-board).
- **Follows Paseo.** Fonts, sizes, colours and language follow the host by default; clients on
  the same daemon share chat preferences. Some board settings stay on each device.
- **Light on reconnect.** The client ships minified and the Tasks board loads only when it is on,
  so the plugin catalog Paseo sends on every reconnect fell from 1,977 KB to 722 KB (measured on a
  Paseo 0.12 daemon when the change landed, 2026-10-23).

---

## Phones and pads

Paseo runs the same plugin on desktop, web, iOS and Android. Better Paseo does not scale a desktop
layout down; each surface picks its form from the device and the room it has.

**Finger or pointer.** The plugin asks the device, not the platform name, because Electron and
phone Safari both report "web". On web a fine pointer that can hover counts as a pointer and a
coarse one as touch; a laptop with a touch screen counts as both. On iOS and Android every screen
is touch, and the first time a trackpad or mouse hovers a row (an iPad with a Magic Keyboard), the
plugin treats that session as having a pointer as well.

| | Phone | iPad and Android tablets | Desktop and web |
| --- | --- | --- | --- |
| Tool rows | 28pt, 44pt press target | 26pt, 44pt press target | 26pt |
| Press a row | opens its [details](#block-details); the icon at the row's start expands it | same; with a trackpad a click expands it | expands it; details from the hover preview or row menu |
| Long press or right-click | row menu: copies, view image, open details, expand | same | right-click opens the row menu |
| Block details | bottom drawer with pinch-to-size text | floating panel up to 760pt, or a side panel on a wide screen | floating or side panel; a drawer in a narrow window |
| Tasks board | one lane at a time, swiped or picked from tabs with lane counts; a tap opens a details sheet | lanes side by side, each card's buttons always shown; details in a sidebar, floating panel or bottom sheet by board width | as a tablet, with the buttons on hover, a right-click menu, double-click and keyboard |
| Hover previews | long-press preview when block details are off | same | hover any collapsed row or path |

### On a phone

- **Rows that fit a thumb.** Tool rows are 28pt in Paseo's compact layout, with summaries cut for
  the narrower column; each row's press target extends to 44pt. A tap opens the row's details, a
  tap on its icon expands it in place, and the header stays where you pressed it while the body
  opens below.
- **A drawer you can pinch.** Block details rise as a bottom drawer that fits its content (up to
  58% of the screen) and pulls up to full height from its handle. Pinch the body with two fingers
  to zoom the text from 60% to 190% of the conversation's font sizes. Both
  prose and code scale together. The line under your fingers stays put, and a **Text size**
  badge with **Reset** shows while you pinch. The daemon shares the zoom level across
  devices. Swipe the header sideways to step to the previous or next block.
- **Sideways, where the screen turns.** Paseo's iOS and Android apps keep a phone in portrait
  (`orientation: "portrait"` in Paseo 0.13's app config). In a phone browser turned sideways, or any
  window at least 600pt wide and under 500pt tall, the details move to a 400pt side panel so the
  timeline stays readable beside them.
- **Selection by touch.** On iOS a long press in a reply places a cursor and drags a selection.
  In a table, double-tap a cell to select it, or hold a cell and drag across rows and columns to
  select a block of cells; the copy menu appears when you lift.
- **Images.** The full-screen viewer pinches about your fingers from a quarter to eight times,
  pans when zoomed, resets on a double tap and closes on a drag up or down. Its file button reads
  **Copy path** and copies the file's absolute path, since the file lives on the daemon's machine.
  A long press on an image in a reply opens **Copy path** and **Quote** at its corner; Quote writes
  the path into the message box, where the agent can read the file, and copies it where there is
  no message box.
- **Tasks in one hand.** The board shows one lane at a time under tabs with each lane's count
  (Input, Running, Review, Done and, while the archived lane is on, Archived); swipe or tap to
  switch. The lanes are native pages, so past the first lane a sideways swipe changes lane instead
  of opening Paseo's agent list. A card ends in its buttons, with Open last at the right. A tap opens
  a details sheet that steps through the lane's cards, with Open or Open to answer and the card's
  Stop, Mark as read, Keep unread or Archive, or Deny and Allow, pinned at the bottom; Stop asks in
  the system dialog first. A text file linked in the sheet opens over it. The header
  keeps search and the archived-lane switch plus Filters; the filter sheet holds the empty-groups
  and subtasks switches, agents, labels, the done window and the sort, and ends with the projects
  and workspaces under a search field. Reset and "Show N tasks" stay pinned at its foot.

| Timeline | Block details drawer, mid-pinch | Tasks board |
| --- | --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-timeline-dark.png"><img width="260" alt="iPhone: a timeline of compact tool rows, each with its program or service icon (Vitest, Playwright, ESLint, TypeScript, Sentry, GitHub, Linear), a reply with a code block and the turn footer, above Paseo's composer" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-timeline-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-details-drawer-dark.png"><img width="260" alt="iPhone: an edit's diff in the block details drawer at the bottom of the screen, mid-pinch, with the Text size 16 and Reset badge over the code" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-details-drawer-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-dark.png"><img width="260" alt="iPhone: the Tasks board with lane tabs and counts, showing the Waiting lane's two cards, each with Allow, Deny, Stop and an Open arrow" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-light.png"></picture> |
| **A running card's details** | **A waiting card's details** | **Filters** |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-dark.png"><img width="260" alt="iPhone: a running card's details sheet with the Running 3 of 6 stepper, the turn timer and context, and Stop and Open pinned at the bottom" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-input-dark.png"><img width="260" alt="iPhone: a waiting card's details sheet showing the command it asks to run, with Deny, Allow and an Open arrow pinned at the bottom" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-input-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-filters-dark.png"><img width="260" alt="iPhone: the Tasks filter sheet with the Show groups with no active tasks switch, agent choices, label choices with counts, and Reset and Show 4 tasks at the bottom" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-filters-light.png"></picture> |

### On a pad

- **Panels instead of a drawer.** From 600pt wide the details open as a floating panel centred over
  the chat, up to 760pt wide; from 960pt, when the chat keeps at least 400pt beside it, as a side
  panel 36% of the window wide (420–640pt). On the simulator an 11-inch iPad gets the floating panel
  in portrait and the side panel in landscape, and a 13-inch iPad gets the side panel already in
  portrait; by the same thresholds a Split View window under 600pt falls back to the drawer. Paseo hands plugins only full-screen modals on
  iOS and Android, so a tap outside the panel closes it (see
  [What a plugin cannot do](docs/limitations.md)).
- **Touch sizes, then pointer sizes.** The details header is 52pt with 36pt buttons and the toolbar
  44pt while you use your fingers. Once a trackpad hovers a row, they shrink to the desktop's 44pt
  and 36pt, a click expands a row in place, and the row's hover actions appear; long press still
  works.
- **A board that keeps its lanes.** The Tasks board keeps the desktop layout on a tablet. With no
  hover to reveal them, every card shows its buttons in a row under its timer: Stop while it runs,
  Mark as read or Keep unread and Archive once it has finished, then Open at the right; a subtask
  with an openable parent also has Open parent; Stop asks
  in the system dialog. A tap chooses a card for the details. Where the details go depends on the
  board's width: a sidebar beside
  the lanes from 1,020pt (a 13-inch iPad in landscape), a floating panel over them from 784pt, and
  under 760pt (an 11- or 13-inch iPad in portrait with Paseo's sidebar open) a bottom sheet.
  Tapping a card opens the sheet at full height. It uses two columns from 640pt. Below 760pt
  the board's header keeps search and the archived-lane switch, and folds the empty-groups switch,
  filters, done window, sort, subtasks switch and lane width into a sheet; the lanes keep their
  width and scroll sideways, from their headers and the gaps between cards as well as from the
  cards.

| 11-inch, portrait: floating panel | 11-inch, landscape: side panel |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-floating-dark.png"><img width="300" alt="11-inch iPad in portrait: an edit's diff in the block details floating panel, centred over the timeline and Paseo's sidebar" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-floating-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-side-dark.png"><img width="440" alt="11-inch iPad in landscape: Paseo's sidebar, the timeline, and an edit's diff in the block details side panel on the right" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-side-light.png"></picture> |

| 13-inch, landscape: Tasks with the details sidebar | 13-inch, portrait: Tasks with the details sheet |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-dark.png"><img width="440" alt="13-inch iPad in landscape: the Tasks board's one-row toolbar and lanes, every card with Stop and Open and a dashed subagent card under Running, with a waiting card's details in the sidebar on the right" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-sheet-dark.png"><img width="300" alt="13-inch iPad in portrait: the Tasks board's lanes, with a dashed subagent card and a failed card under Review, above a two-column bottom sheet with a waiting card's details, Stop and Open, Allow and Deny" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-sheet-light.png"></picture> |

Keyboard shortcuts, the desktop hover preview, Command-click table ranges, and the board's
double-click and right-click menu are web and desktop only; an iPad with a keyboard does not get
them.

---

## Performance

Tested revision `65cad852` (a development revision 50 commits after the 1.8.0 release) against Paseo 0.18.2 on a Mac Studio (Apple M5 Max, 18 cores, 64 GB, macOS 27.0.1) on 2026-12-02, across 220 serial replays in 11 scenarios (iOS tests ran on a simulator and do not establish physical-device performance). The code block streaming row was re-measured at `8b8c7bc7`, which fixes two regressions it had at `65cad852`, in a separate batch on 2026-12-03 where both configurations ran slower; its verdicts use ratios within that batch, and the other ten rows are the `65cad852` matrix:

- **88% less Web main-thread task time on long replies:** Whole-replay task duration dropped from 18.984s to 2.221s; across 11 scenarios, 6 improved, 4 were even, and 1 was higher. Paseo 0.18 folds a completed turn into one summary row, so several scenarios where Better Paseo used to save time are now even.
- **98% less Web timeline-row render time on long replies:** Host React Profiler row render time dropped from 10,418.4ms to 207.9ms.
- **iOS whole-app CPU time:** Dropped 58% on long replies (11.68s vs 27.95s, with dropped frames down from 1,063 to 49); across 11 scenarios, 5 improved, 4 were even, and 2 were higher.
- **Regressions:** history replay is higher on Web (34% more main-thread time, 0.681s vs 0.506s; the no-plugin baseline is bimodal, landing near 0.42s or 0.54s per run, and fresh arrays on host agent updates are [one known source](docs/performance.md#method-and-limits) of the overhead) and on iOS (24% more app CPU, 1.26s vs 1.02s); the longest iOS frame on the long reply is 468.8ms against the host's 200.5ms.
- **Streaming layout shift (CLS):** Across 11 scenarios, 3 improved, 3 were even, and 5 were higher; apart from code block streaming (0.030 vs 0.0013, from the `8b8c7bc7` batch), Better Paseo's higher readings stay below 0.002.
- **Measured memory:** Across the Web scenarios, Better Paseo uses 9.2–15.9 MB more post-GC JavaScript heap than no plugin.

![Web main-thread time](docs/perf/readme/web-cpu.en.svg)

### Where the time goes

- **Skip unchanged rows.** Semantic theme and data comparisons let unchanged cards skip rendering entirely.
- **Parse replies incrementally.** Finished Markdown blocks are cached; only the growing tail is repaired during streaming. Long replies split into blocks that the native host can virtualize; Copy retains full source.
- **Draw tool bodies on demand.** Collapsed rows do not mount their bodies. Completed code requests daemon highlighting; large code and terminal output render in batches with a Show all control.
- **Reduce continuous animation work.** The Web running dot uses CSS and stops for Reduced Motion; decorative shadows, blur and breathing loops are removed.
- **Send less on reconnect.** The client ships minified and the Tasks board loads only when enabled (cutting reconnect catalog payload from 1,977 KB to 722 KB on a Paseo 0.12 daemon). Brand marks and Inter are delivered on demand, and client source stays ASCII for Hermes one-byte strings.

> [!NOTE]
> For complete measurement methodology, testing conditions, simulator limits, and full 11-scenario comparison tables for Web, iOS, CLS, and JavaScript heap, see the dedicated [Performance Benchmarks](docs/performance.md) documentation.

---

## Timeline

The cover, videos and the file-preview and selected-row examples show `65cad852`, a development revision 50 commits after the 1.8.0 release, on Paseo 0.18.2: a Release build on iPhone 17 Pro and 11-inch iPad Pro simulators (iOS 26.5) and Paseo's web client, with sample agents and data. They are simulator and web captures, not recordings from a physical device. Earlier reference screenshots date from October 26–27, 2026. The desktop board and timeline shots come from `948b8720` on Paseo
0.13.0's web app; the phone and iPad shots were taken or rechecked at
`8802deb8` on Paseo 0.13.0 Release builds on iOS 26.5 simulators (iPhone 17 Pro, 11-inch and
13-inch iPad). `948b8720..8802deb8` changes only the phone search and filter sheet, which the
desktop shots do not show. Card and setting screenshots come from the offline Web showcase and were
rechecked at `948b8720`; where nothing had changed, the earlier capture was kept. All data is
sample fixture data. The other screenshots default to light
and switches to dark with the reader's theme. Performance versions and conditions are identified in [Performance](#performance) (full details in [Performance Benchmarks](docs/performance.md)).

Everything below is on top of what Beautiful Chat already drew: typed tool cards, Shiki
highlighting, image reads, opening files and the plugin's own find bar.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--thread-dark.png"><img alt="One whole turn, top to bottom" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--thread-light.png"></picture>

### Agent steps

**Agent steps** sets how much of each turn the chat shows. It sits under **General** in the
settings, in a pill beside Paseo's message box and behind the `/bp-timeline` command (`1`, `2` or `3`
selects a level, no argument cycles through them). All clients on the same host share this setting.

- **Simple:** the conversation and its results. Tool calls, reasoning, checklists and compaction
  rows are hidden; questions, plans, agent notices and Oh My Pi's background jobs stay.
- **Standard** (default) hides reasoning and groups reads, edits, writes and commands in one work card when
  **Plugin markdown for replies** is on. Select the failure count to see failed or cancelled
  calls, including commands with nonzero exit codes. Questions, plans, `apply_patch` and subtasks
  keep their own rows. While a turn runs, the card appears in the chat footer if no row can hold it.
- **Detailed:** every call, thought and checklist has its own row, as described below.

The work card's first row, **Work · N steps · M tool calls**, opens the turn in the details panel:
its first thought, which can be translated in place, then every call under a filter bar by kind.
**Edited N files** carries the turn's `+N −M` and **View changes**, which opens the first file's
changes; a press on the row lists the files. Each file has a round badge counting how many of the
turn's calls edited or wrote it, then its own `+N −M`. The path opens the whole file as it is now in
the details panel and the count opens only the turn's changes to it; a file that cannot show as
text (no workspace path, over the preview limit, binary or gone) opens its changes from the path as well.
With block details off, a file's changes open under the card.

### Tool rows

Most cards read the tool detail Paseo hands every plugin, so they work whichever agent made the
call: reads, writes, edits, shell and Git commands, searches, fetches, sub-agents, plans, MCP calls
(in Claude's `mcp__server__tool`, Codex's `server.tool` and Oh My Pi's `server / tool` forms) and
Paseo's own tools. Calls Paseo passes as plain text get a label-and-text card.

Oh My Pi's `hub` tool and its GitHub device calls are matched by name and have cards of their
own; no other agent sends them. On Paseo 0.11 and later, Oh My Pi's `eval` and `ask` calls reach
plugins as plain text and `task` arrives as a sub-agent item. `eval` reads as **Run code** with its
output and line count. An answered `ask` becomes a question card with the option each question
chose (the options it did not choose are not recorded), or an **Answered** row with the chosen
values when only those reach the plugin; a waiting or interrupted `ask` stays a plain text card.

Some other providers' calls are matched by name too:

- **Antigravity:** `update_steps` reads as **Update steps** with the step under way and its progress
  (2/4) and draws its steps as a checklist; `ask_question` draws as a question card with the chosen
  options marked and written-in answers kept; `call_mcp_tool`, which reaches Paseo as a shell call,
  draws as an MCP call; `manage_task` reads as "Task status", "Stop task" or "List tasks". The
  checklist and question cards switch to the raw JSON from their toolbar.
- **Codex:** Paseo's supervisor notices (`agent_finished`, `agent_needs_permission`,
  `agent_closed`, `heartbeat` and the rest) draw as the same agent status card Claude and
  Antigravity get, at every [Agent steps](#agent-steps) level.
- **Claude and Paseo:** Claude's `Monitor` reads as its description; Paseo's schedule and workspace
  tools get rows with counts, and Paseo answers a provider wraps (Claude's `{ output }`,
  Antigravity's summary lines) are still read.

**Tools left to other plugins** in the settings takes tool names or MCP server names, separated by
commas; those calls are left to Paseo or another plugin's renderer, as are the known Bots cards.

- Every call starts as one borderless row with a summary built for its type: the command, the path
  and line range, `+4 −2` for an edit, the exit code and duration. The row is 26pt, 28pt in
  Paseo's compact phone layout, and grows with **Block text size**. With a pointer a click expands
  the card in place; on a touch screen a tap opens its [details](#block-details), and a tap on the
  icon at the row's start expands it.
- The open or closed state is kept per call (`agentId:callId`) outside the component, so it
  survives completion, scrolling into history and remounts. On iOS and Android the header stays
  where it was pressed and the content opens below it.
- A failed call with its own row shows a one-line error; with **Open failed calls** on, it starts expanded unless
  the reader has already chosen its open or closed state.
- Rows keep the time they first appeared, so parallel reads no longer reorder or change spacing
  when one finishes first.
- Row heads show an icon, a label or both. Long code and terminal output fold to 12 lines.
- **Block text size** changes prose in tool, thought, checklist and notice rows; code, diffs and
  terminal output keep their code font size.
- Paseo's own tools carry the Paseo mark; agent cards and reply footers use the agent's provider
  mark, independently of the selected model.
- Every op of Oh My Pi's `hub` tool has a card: processes, messages and job snapshots. The cards
  report; they carry no buttons, since a plugin cannot restart or cancel anything.
- Across agents, recognized question calls with structured `questions` data render as paginated
  transcripts with choices, recorded answers and status. **Show raw data** reveals the payload;
  the transcript is read-only, and Paseo still handles answers. Questions stay wrapped in previews
  for readability.
- When a background sub-agent from an earlier turn keeps reporting, Paseo 0.12 can append a second
  copy of a tool row; the plugin hides such copies (see
  [Paseo issues the plugin works around](docs/limitations.md#paseo-issues-the-plugin-works-around)).

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--questions-dark.png"><img alt="Structured question transcript with recorded answers" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--questions-light.png"></picture>

| Shell and Git | Read |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-bash-dark.png"><img alt="Shell and Git tool calls" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-bash-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-read-dark.png"><img alt="Read tool call" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-read-light.png"></picture> |
| **Edit** | **Hub** (Oh My Pi) |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-edit-dark.png"><img alt="Edit tool call" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-edit-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--hub-dark.png"><img alt="Hub tool calls" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--hub-light.png"></picture> |

<details>
<summary>More cards: MCP, Paseo tools, image read, syntax block, a <code>thinking</code> tool</summary>

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-mcp-dark.png"><img alt="MCP tool call" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-mcp-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--paseo-dark.png"><img alt="Paseo tool call" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--paseo-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-thinking-dark.png"><img alt="Thinking tool call" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-thinking-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-image-dark.png"><img alt="Image read" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-image-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--syntax-dark.png"><img alt="Syntax block" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--syntax-light.png"></picture>

</details>

### Tool icons

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-icons-dark.png"><img alt="Every icon a tool row can draw: four real shell rows and four MCP and agent rows on top, then 16 tool kinds, 101 shell program icons and 75 MCP services, grouped by what they are for" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-icons-light.png"></picture>

<sub>Captured on 2026-10-25 from `2490d376` in the offline Web showcase, at 2x. Every icon in it comes
from the plugin's own lookups, so a name the plugin does not know would fail the capture.</sub>

The icon at the start of a tool row says what the call works on, not only which tool made it:

- **Shell commands draw the program they run**: 101 icons for 209 programs, from `python` and
  `cargo` to `kubectl`, `xcrun simctl` and `ffmpeg`. The plugin reads past shell setup and wrappers
  (`cd app &&`, `sudo`, `env`, `FOO=1`), drops version suffixes and `.exe` (`python3.12` is
  `python`, `pip3` is `pip`), and a runner draws the program it fetches when that one has an icon
  (`npx playwright test` draws Playwright). Coding agents started from the shell (`claude`,
  `codex`, `gemini` and the rest) draw the same provider mark as their agent rows. A program it
  does not know keeps the terminal icon.
- **MCP calls draw the service they call**: 75 services, matched by the server's name with case and
  separators dropped, so Claude's connectors (`claude_ai_Google_Calendar`), local servers
  (`linear-server`, `mcp-server-git`) and the Codex and Oh My Pi forms all match. Atlassian's
  server draws Confluence for its `confluence_*` tools and Jira for the rest. An unknown server
  keeps the plug.
- **Everything else draws its kind**: shell, read, edit and write, search, fetch, Git, GitHub,
  sub-agent, MCP, plan, thinking, question, Oh My Pi's hub, Paseo, plain text and a wrench for the
  rest.
- Brand marks are line drawings in the row's icon colour, matched to the 1.5 stroke of Paseo's own Lucide
  icons, so a turn that mixes tools still reads as one icon set. The daemon serves each mark the
  first time a row needs it, so their image data stays out of the client bundle Paseo resends on
  every reconnect.
- **Row icons and labels** in settings shows the icon, the tool's label or both.

<details>
<summary>All 209 shell programs and their icons</summary>

| Group | Icon | Programs |
| --- | --- | --- |
| Languages and runtimes | Python mark | `python` `pip` `uv` `uvx` `poetry` `pytest` `ipython` `conda` `pipx` `ruff` `mypy` |
|  | Node.js mark | `node` |
|  | Deno mark | `deno` |
|  | Bun mark | `bun` `bunx` |
|  | TypeScript mark | `tsc` `tsx` `ts-node` |
|  | Lucide `Coffee` | `java` `javac` `jar` `mvn` `mvnw` `gradle` `gradlew` |
|  | Kotlin mark | `kotlin` `kotlinc` |
|  | Go mark | `go` `gofmt` |
|  | Rust mark | `cargo` `rustc` `rustup` |
|  | Lucide `Gem` | `ruby` `gem` `bundle` `bundler` `rake` `rails` `irb` |
|  | PHP mark | `php` `composer` |
|  | Swift mark | `swift` `swiftc` |
|  | C++ mark | `gcc` `g++` `clang` `clang++` `cmake` |
|  | C# mark | `dotnet` |
|  | Flutter mark | `flutter` `dart` |
|  | PowerShell mark | `pwsh` `powershell` |
| Packages and build | npm mark | `npm` `npx` |
|  | pnpm mark | `pnpm` `pnpx` |
|  | Yarn mark | `yarn` |
|  | Lucide `Beer` | `brew` |
|  | Lucide `Hammer` | `make` |
|  | Vite mark | `vite` |
|  | webpack mark | `webpack` `webpack-cli` |
|  | Turborepo mark | `turbo` |
| Front end and frameworks | ESLint mark | `eslint` |
|  | Prettier mark | `prettier` |
|  | Next.js mark | `next` |
|  | Nuxt mark | `nuxt` `nuxi` |
|  | Angular mark | `ng` |
|  | Astro mark | `astro` |
|  | Svelte mark | `sv` `svelte-kit` |
|  | Vue mark | `vue` |
|  | Tailwind CSS mark | `tailwindcss` |
|  | React Native mark | `react-native` |
|  | Expo mark | `expo` `eas` |
|  | Lucide `Atom` | `electron` `electron-builder` `electron-forge` |
|  | Django mark | `django-admin` |
|  | Laravel mark | `laravel` |
|  | Jupyter mark | `jupyter` `jupyter-lab` `jupyter-notebook` |
| Tests and browsers | Vitest mark | `vitest` |
|  | Lucide `FlaskConical` | `jest` `mocha` |
|  | Playwright mark | `playwright` |
|  | Puppeteer mark | `puppeteer` |
|  | Cypress mark | `cypress` |
|  | Storybook mark | `storybook` |
|  | Chrome mark | `google-chrome` `google-chrome-stable` `chrome` `chromium` `chromium-browser` |
|  | Postman mark | `postman` `newman` |
| Apple and Android | Apple mark | `xcodebuild` `xcrun` `pod` |
|  | Lucide `Smartphone` | `simctl` `serve-sim` `ios-deploy` |
|  | Android mark | `adb` `emulator` `avdmanager` `sdkmanager` |
| Cloud and deploy | AWS mark | `aws` |
|  | Google Cloud mark | `gcloud` `gsutil` |
|  | Azure mark | `az` |
|  | Vercel mark | `vercel` |
|  | Cloudflare mark | `wrangler` |
|  | Supabase mark | `supabase` |
|  | Firebase mark | `firebase` |
|  | Netlify mark | `netlify` `ntl` |
|  | Heroku mark | `heroku` |
|  | Stripe mark | `stripe` |
| Containers and infrastructure | Docker mark | `docker` `docker-compose` |
|  | Lucide `Container` | `podman` `podman-compose` |
|  | Lucide `ShipWheel` | `kubectl` `helm` `minikube` `kind` `k9s` |
|  | Terraform mark | `terraform` |
|  | Ansible mark | `ansible` `ansible-playbook` `ansible-galaxy` `ansible-vault` `ansible-inventory` |
|  | Nginx mark | `nginx` |
|  | Lucide `Server` | `ssh` `scp` `sftp` `rsync` `mosh` |
| Data | PostgreSQL mark | `psql` `pg_dump` `pg_restore` |
|  | MySQL mark | `mysql` `mysqldump` |
|  | MongoDB mark | `mongosh` `mongo` |
|  | Lucide `Feather` | `sqlite` |
|  | Redis mark | `redis-cli` `redis-server` |
|  | Kafka mark | `kcat` `kafkacat` `kafka-topics.sh` `kafka-console-consumer.sh` `kafka-console-producer.sh` |
|  | Prisma mark | `prisma` |
| CI and monitoring | Jenkins mark | `jenkins` `jenkins-cli` |
|  | CircleCI mark | `circleci` |
|  | SonarQube mark | `sonar-scanner` |
|  | Grafana mark | `grafana` `grafana-cli` |
|  | Prometheus mark | `prometheus` `promtool` |
|  | Lucide `Dog` | `datadog-ci` |
|  | Jira mark | `jira` |
| Code hosting, agents and editors | GitHub mark | `gh` |
|  | GitLab mark | `glab` |
|  | Paseo mark | `paseo` |
|  | Claude provider mark | `claude` |
|  | Codex provider mark | `codex` |
|  | Gemini provider mark | `gemini` |
|  | OpenCode provider mark | `opencode` |
|  | Cursor provider mark | `cursor-agent` |
|  | Copilot provider mark | `copilot` |
|  | Ollama provider mark | `ollama` |
|  | Oh My Pi provider mark | `omp` |
|  | VS Code mark | `code` |
|  | Vim mark | `vim` `vi` `gvim` |
| Utilities | Lucide `Globe` | `curl` `wget` `http` `xh` |
|  | Lucide `Search` | `rg` `grep` `find` `fd` `ag` |
|  | Lucide `Braces` | `jq` `yq` |
|  | Lucide `FileDiff` | `diff` `colordiff` `difft` |
|  | Lucide `Archive` | `tar` `zip` `unzip` `gzip` `gunzip` `7z` `xz` |
|  | Lucide `Clapperboard` | `ffmpeg` `ffprobe` |
|  | Lucide `ExternalLink` | `open` `xdg-open` |

</details>

<details>
<summary>All 75 MCP services and their icons</summary>

The name is lower-cased and stripped of everything but letters and digits before it is matched,
so `Google_Calendar`, `google-calendar` and `googlecalendar` are the same name. A name matches
when it contains the listed word; a word with `*` only matches at the start, and Git and Time match
only their whole names, so `github` and `timeline` stay out.

| Group | Service | Icon | Server names it matches |
| --- | --- | --- | --- |
| Code and CI | GitHub | GitHub mark | `github` |
|  | GitLab | GitLab mark | `gitlab` |
|  | Git | Lucide `GitBranch` | `git`, `mcp-server-git`, `git-mcp` |
|  | Gitee | Gitee mark | `gitee` |
|  | Bitbucket | Bitbucket mark | `bitbucket` |
|  | Jenkins | Jenkins mark | `jenkins` |
|  | CircleCI | CircleCI mark | `circleci` |
|  | SonarQube | SonarQube mark | `sonar` |
|  | Ansible | Ansible mark | `ansible` |
| Work and docs | Linear | Linear mark | `linear` |
|  | Jira | Jira mark | `jira`, `atlassian` |
|  | Confluence | Confluence mark | `confluence`; Atlassian tools named `confluence_*` |
|  | Notion | Notion mark | `notion` |
|  | Trello | Trello mark | `trello` |
|  | Asana | Asana mark | `asana` |
|  | Airtable | Airtable mark | `airtable` |
|  | Figma | Figma mark | `figma` |
|  | Sentry | Sentry mark | `sentry` |
| Chat and mail | Slack | Slack mark | `slack` |
|  | Feishu / Lark | Feishu mark | `feishu`, `lark` |
|  | DingTalk | DingTalk mark | `dingtalk`, `dingding` |
|  | WeCom | WeCom mark | `wecom`, `wework`, `wechatwork`, `qywx` |
|  | Microsoft Teams | Teams mark | `teams` |
|  | Discord | Discord mark | `discord` |
|  | Telegram | Telegram mark | `telegram` |
|  | Gmail | Gmail mark | `gmail` |
|  | Zapier | Zapier mark | `zapier` |
| Google | Google Calendar | Google Calendar mark | `googlecalendar`, `gcal` |
|  | Google Drive | Google Drive mark | `googledrive`, `gdrive` |
|  | Google Maps | Google Maps mark | `googlemaps`, `gmaps` |
|  | YouTube | YouTube mark | `youtube` |
| Browsers and devices | Chrome | Chrome mark | `chrome` |
|  | Playwright | Playwright mark | `playwright` |
|  | Puppeteer | Puppeteer mark | `puppeteer` |
|  | Browserbase, browser-use | Lucide `AppWindow` | `browserbase`, `browseruse`, `browsermcp`, `browsertools` |
|  | iOS Simulator | Lucide `Smartphone` | `iossimulator`, `simulator`, `simctl`, `servesim`, `mobile*` |
|  | Xcode | Apple mark | `xcode` |
|  | Android | Android mark | `android`, `adb` |
|  | Computer use | Lucide `MousePointer2` | `computeruse`, `cuadriver` |
|  | Desktop Commander | Lucide `SquareTerminal` | `desktopcommander` |
| Cloud and data | AWS | AWS mark | `aws`, `bedrock` |
|  | Docker | Docker mark | `docker` |
|  | Kubernetes | Lucide `ShipWheel` | `kubernetes`, `k8s`, `kubectl` |
|  | Terraform | Terraform mark | `terraform` |
|  | Vercel | Vercel mark | `vercel` |
|  | Cloudflare | Cloudflare mark | `cloudflare` |
|  | Supabase | Supabase mark | `supabase` |
|  | Firebase | Firebase mark | `firebase` |
|  | Netlify | Netlify mark | `netlify` |
|  | Heroku | Heroku mark | `heroku` |
|  | Stripe | Stripe mark | `stripe` |
|  | PostgreSQL | PostgreSQL mark | `postgres` |
|  | MySQL | MySQL mark | `mysql` |
|  | MongoDB | MongoDB mark | `mongo` |
|  | SQLite | Lucide `Feather` | `sqlite` |
|  | Redis | Redis mark | `redis` |
|  | Kafka | Kafka mark | `kafka` |
|  | Elastic | Elastic mark | `elastic`, `kibana` |
| Monitoring | Grafana | Grafana mark | `grafana` |
|  | Prometheus | Prometheus mark | `prometheus` |
|  | Datadog | Lucide `Dog` | `datadog` |
|  | Postman | Postman mark | `postman` |
| Search and utilities | Brave Search | Brave mark | `brave` |
|  | Perplexity | Perplexity mark | `perplexity` |
|  | Tavily, Serper, SearXNG, Kagi, Exa | Lucide `Search` | `tavily`, `serper`, `searxng`, `kagi`, `exa*` |
|  | Fetch, Firecrawl | Lucide `Globe` | `fetch`, `firecrawl` |
|  | Context7 | Lucide `LibraryBig` | `context7` |
|  | Memory | Lucide `BrainCircuit` | `memory` |
|  | Sequential Thinking | Lucide `Lightbulb` | `sequentialthinking` |
|  | Time | Lucide `Clock` | `time`, `mcp-server-time`, `time-mcp` |
|  | Filesystem | Lucide `FolderOpen` | `filesystem` |
|  | EverArt | Lucide `Palette` | `everart` |
|  | Everything | Lucide `Blocks` | `everything` |
|  | OpenAI | OpenAI mark | `openai` |
|  | Paseo | Paseo mark | `paseo*` |

</details>

<details>
<summary>The 16 tool kinds</summary>

| Kind | Icon |
| --- | --- |
| Shell (`bash`, `shell`) | Lucide `SquareTerminal`, or the program's icon |
| Read | Lucide `FileText` |
| Edit, Write | Lucide `Pencil` |
| Search | Lucide `Search` |
| Fetch | Lucide `Globe` |
| Git, worktree setup | Lucide `GitBranch` |
| GitHub | GitHub mark |
| Sub-agent | Lucide `Bot`, or the agent's provider mark on agent rows |
| MCP | Lucide `Plug`, or the service's icon |
| Plan | Lucide `ListChecks` |
| Thinking | Lucide `Lightbulb` |
| Question | Lucide `MessageCircleQuestion` |
| Hub (Oh My Pi) | Lucide `Radio` |
| Paseo | Paseo mark |
| Plain text | Lucide `MessageSquare` |
| Anything else | Lucide `Wrench` |

</details>

### Reasoning and checklists

- Reasoning rows appear at the **Detailed** level. Reasoning is split only on real structure
  (`**Title**` and headings), not on blank lines. It is collapsed by default, and while it streams
  the row previews the current heading. A long paragraph folds to four lines behind the same fold
  control the Tasks details use.
- Durations are shown only when this client actually watched the reasoning stream; nothing is
  estimated.
- Checklists show the phase, per-task status, durations, and a blocked task with its reason. A
  progress ring tracks completed tasks and becomes a check when all are done. The header's window
  button opens the live checklist in a panel that stays open as you use the timeline and follows the
  newest list; long titles can wrap there.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--reasoning-dark.png"><img alt="Reasoning trace" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--reasoning-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tasks-dark.png"><img alt="Checklist" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tasks-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--checklist-window-dark.png"><img alt="Live checklist in a floating window" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--checklist-window-light.png"></picture>

### Replies

- Markdown is drawn by the plugin with headings, lists, task lists, quotes, highlighted code blocks
  and local images. Three styles: **Document**, **Compact** and **Terminal**.
- Unlabelled, Markdown and plain-text code fences can open a maximized preview window. Switch
  between rendered Markdown and raw text, copy the source, and use **Wrap lines** in raw-text mode.
  The window stays separate from the compact reply.
- Tables have column rules, a header fill and a rounded frame; cells are a size smaller with tighter
  lines, and column widths account for tabular digits and CJK width.
- Every table has a copy control at its top-left corner. On web and desktop, hovering it (or a
  long press on a touch screen) opens **Copy as Markdown** and **Copy as image**, a picture of the
  table as drawn; a plain press copies the Markdown. On iOS and Android it copies the Markdown.
- On web and desktop, double-click a cell to select its text. On iOS and Android, double-tap a cell.
  To select a block of cells, hold a cell and drag across rows and columns; with a mouse, dragging
  from one cell into another works too. On web and desktop, hold Command (Ctrl on Windows and
  Linux) and press or drag across cells to add another range without dropping the ones already
  selected; every range then takes the columns of the one drawn last. The menu appears on release:
  one cell copies its text, several copy a Markdown table of the selected rows and columns, in table
  order, under their header. The corner menu always offers
  **Copy selected**, and **Add to chat** where Paseo lets the plugin write into the composer.
- Each completed turn has a footer under its final reply with Copy and its time, plus the provider
  mark, model, thinking level and observed duration when available. Hover over it, or on a touch
  screen tap the model or the time, for a **Turn details** bottom sheet: agent,
  model, thinking level, start, end, elapsed time and input, cached and output tokens. With a mouse
  the model name copies when clicked and confirms with a toast; on touch the sheet copies it. Completed-turn
  footers remain during a later run. Turn **Plugin markdown for replies** off to restore Paseo's
  full footer, including its Fork action.
- Open a local image full screen and use the arrows to browse other images in the same reply.
- On web and desktop, a right-click on a reply block opens **Copy**, **Quote** and, with
  [translation](#translation) on, **Translate**; over selected text they act on the selection.
  Quote on a block that holds only images attaches the image files to the message box, as pasting
  them would. On iOS and Android a long press on a reply image offers **Copy path** and **Quote**
  (see [On a phone](#on-a-phone)).
- Code blocks, Codex cards and notices sit on the code surface under a compact header: the title,
  then icon actions that name themselves on hover, with **Translate** among them when translation
  is on and the card has text to translate.
- Completed `mermaid` code blocks use Paseo’s diagram renderer, including its source and
  fullscreen controls. The plugin shows source while an unfinished fence is streaming.
- Hover over or tap a Feishu @mention with an avatar to view a contact card and open a chat in Feishu. Depending on the available profile, the card shows department, job title, alias, a copyable email address, location, and whether the person has left the organization, loaded from the local Feishu bridge on the task's host.
- Turn **Plugin markdown for replies** off for Paseo’s own images and file links.

Choose **Copy as image** from the selection menu to copy the selected rows with the header. The PNG preserves the table styling and has transparent margins.

![Clipboard PNG of the Payment and Shipping rows with the four column headers](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-table-export.png)

| Table copy menu | Selected cell actions |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-copy-menu-dark.png"><img alt="Table copy menu" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-copy-menu-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-selection-dark.png"><img alt="Selected table cell actions" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-selection-light.png"></picture> |

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-styles-dark.png"><img alt="Document, Compact and Terminal markdown styles" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-styles-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-preview-window-dark.png"><img alt="Maximized Markdown code preview in raw-text mode" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-preview-window-light.png"></picture>

### Images

- An image read draws the file: dimensions and size from its header, a thumbnail sized to its
  content, and an eye toggle that keeps the header where it was pressed.
- The full-screen viewer zooms from 0.25× to 8× with buttons, the wheel or a pinch about the
  pointer, pans by drag, resets on double press, and closes on a drag up or down, the backdrop,
  Esc or Android's back button. The viewer's file button opens the image in its default app on a
  desktop, on the daemon's machine (**Open in default app**, see [Opening files](#opening-files)); on
  a touch device it reads **Copy path** and copies the file's absolute path instead, since the file
  lives on the daemon's machine. The same holds for every image the viewer opens, from a read card
  or from a reply. On desktop and web, hover a toolbar button to see its name; viewer button names
  follow the plugin's language setting.
- On a touch device, a tap on an image row opens the viewer. A long press on the image card's
  header opens it on iOS and Android.
- Bytes come from the daemon (`file.image`) the first time a row is opened, previewed or
  long-pressed. PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG are recognised; files over 3 MB report
  their size instead of inlining.
- When multiple read cards point to the same image, each card displays it.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--shared-image-cards-dark.png"><img alt="Two read cards displaying the same image" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--shared-image-cards-light.png"></picture>

### Hover previews

On desktop and web, resting the pointer on a collapsed tool row, thought row, image or path opens
a scrollable preview after a delay you set (0–10 s). It shades every other line. You can wrap lines,
show line numbers, move, resize or maximize the preview. A checklist can open its live list in a
floating window, and a Markdown code block can open its own maximized preview. When a preview is
following live output, it glides along as the content grows. With block details on, the preview's
header gains **Open in panel**. With block details off, long-press a collapsed row on a phone or
tablet to open the same preview between Paseo's top bar and composer, where it can be dragged,
resized and its text selected. While a preview translates, its content dims and the panel stays
under the pointer.

On web and desktop, resting the pointer on a web link in a reply opens a link card: the site's icon
and domain, the page's title and the address, with **Open in browser**, **Copy link** and, with
translation on, **Translate** for the title. The daemon reads the title (**Page titles in link cards**); intranet
names and addresses are never read. A local file link gets a file card instead (see
[Opening files](#opening-files)).

### Paths, copying and selection

- Paths are relative to the workspace and shortened in the middle, keeping the file name; a
  worktree's main repository is shown by name. Copying a path from a row or a menu gives the
  absolute path.
- Copy goes through the host's `copyText` everywhere, so it works on iOS and Android too: hover on
  desktop, the row menu on touch (long press), or the `⋯` menu. Plain-text code blocks can wrap and
  have a copy button.
- Selecting text in a card on web or desktop raises **Copy** and **Add to chat**, which quotes the
  selection in the composer, fenced when it came from code, plus **Translate** when
  [translation](#translation) is on. The bar closes on scroll; if no composer is visible, **Add to
  chat** copies the selection instead.
- On a touch screen, a press on a path inside a reply copies the text as shown, and a path in a tool
  row copies the absolute path (a text file opens in the details panel instead; see
  [Opening files](#opening-files)). On any device, a link to a file that no longer exists copies
  the pressed text.
- On iOS and Android, a hold on a web link in a reply copies its address and confirms with a toast;
  a tap opens it.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--selection-actions-dark.png"><img alt="Selected text with Copy and Add to chat actions" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--selection-actions-light.png"></picture>

### Prompt bubble

Paseo draws prompts with its native images, attachments and rewind menu.

### Errors and system messages

- An agent error is drawn as a notice card carrying its message.
- Oh My Pi sends job results, relayed messages and reminders as message text wrapped in tags such
  as `<system-notice>` or `<irc>`, and Paseo files them as replies. With **Plugin markdown for
  replies** on, they are drawn as system cards (a title, chips for agent, status and duration, and
  the rest of the body) instead of raw XML.

Paseo still draws native permission prompts and owns their approve and deny actions. Agent-operation
cards can also show a child's pending permission or structured questions read-only; answer them in
that agent's chat.

### Language

Better Paseo draws its interface in English, Simplified Chinese, Traditional Chinese, Japanese and Korean. With **Language** set to **Follow Paseo**, the plugin follows Paseo's language setting, or the device language when Paseo follows the system, falling back to English for other locales. You can also select one of the five languages directly.

The interface language covers the settings page, the Tasks board and the timeline's own controls, including tooltips, copy menus, toasts, the details panel, thought step summaries, the reply footer, turn details, question transcripts, status words and image viewer button names. Untranslated accessibility labels and everything the agent wrote remain in their original language. Turn on [Translation](#translation) to translate messages and tool output on demand.

### Translation

Translation is off by default and never runs on its own: nothing is translated until you press
**Translate**, and the original stays in place beside the translation. Turn it on under
**Translation** on the settings page and choose how it translates:

- **Free:** public machine translation (Microsoft, Google, Tencent TranSmart or Yandex, or
  **Automatic**, which tries them in turn). No key; the device sends the text itself.
- **OpenAI compatible:** use your own endpoint, key, model and prompt. The daemon sends the
  text and streams the translation back.
- **Agent:** a provider already signed in to Paseo. It waits for a Paseo release that can start a
  helper agent without tools, and shows as unavailable until then.

The target language follows the interface language unless you pick one. **Translate** appears in a
reply block's gutter and right-click menu, on a thought, on the selection bar and in the details
panel's right-click menu (web), in hover and full-screen previews, and in card headers such as
questions, notices, tables and checklists.

---

## Block details

A block's details open from its row: a tap on a touch screen; on desktop and web, **Open in
panel** in the hover preview or **Open details** in the row menu (right-click). Tool, thought,
activity, checklist and code block rows open them; an image row opens the image viewer instead.
A second tap on the open row closes the panel. The same panel shows the work card's steps and file
changes and a text file opened from a link (see [Opening files](#opening-files)). A link pressed
inside the panel stacks its view: **Back** in the header, Esc or Android's back button returns to
the view it opened over, at its height, width and scroll, and closes the panel only when nothing is
stacked.

The form follows the window, and changes once the window has held its new size for a moment,
keeping the block, its scroll position and wrap:

| Window | Form |
| --- | --- |
| under 600pt wide | bottom drawer with a scrim, full width |
| at least 600pt wide and under 500pt tall (a phone browser turned sideways; Paseo's apps keep phones in portrait) | side panel, 400pt |
| 600–960pt, or wider when a side panel does not fit | floating panel centred over the chat, up to 760pt |
| from 960pt, when the chat keeps at least 400pt beside it | side panel on the right, 36% of the window (420–640pt) |

Each change has a 16pt margin, so a window resized around a threshold does not flip back and
forth. On web the floating and side panels are not modal: the rows behind stay live, and the side
panel's left edge drags its width. On iOS and Android every form is a modal; the floating and side
panels close on a tap outside them, and Android's back button closes any form.

- **Header.** The row's icon, a title that grows to four lines, the block's status, duration and
  place in the turn, and previous, next and close. On a touch screen, swipe the header to step
  between blocks; at the oldest loaded block a swipe back asks for older rows. The timeline scrolls
  the open row into view and marks it.
- **Toolbar.** Wrap, the text size (smaller, the size, which resets it, and larger), the content's
  own controls (the pager of a merged row or a question, render or raw), the tool's copy actions
  and full screen. Copies that do not fit fold into **More**; the first stays visible. A streaming
  block follows its tail, with a **Back to latest · N new lines** pill once you scroll up.
- **Drawer.** Its height fits the content, up to 58% of the screen, and a running block grows it
  up to that cap. Tap the handle to switch between fit and full height; drag the handle or the
  header, or pull down once the body is at its top. A drag down from fit closes it, and a quick
  flick down from full height closes it too.
- **Preview text zoom.** At 100%, prose and code use the conversation's respective font sizes.
  Headings follow the document styles. The header and toolbar stay the same size.
  Use A− and A+ to change zoom by 10 percentage points (60%–190%). Select the percentage to reset.
  On web and desktop, use +, − and 0. On iOS and Android, pinch the body to zoom.
  The line under your fingers stays in place. Long text reflows once when you lift your fingers.
  Devices connected to the same daemon share the percentage. Earlier defaults of 13 and 14
  become 100%. Other sizes map to the nearest step relative to 14.
- **Row menu.** A long press, or a right-click, opens the row's menu: the tool's copies first, then
  view image, open details and expand or collapse in the timeline.
- **Selected text (web and desktop).** A right-click on text selected in the panel offers **Copy**
  and, with translation on, **Translate**.
- **Keys (web and desktop).** ← and → step blocks, `[` and `]` page a merged row, W wraps, R
  renders, F goes full screen, + and − change the text size and 0 resets it, Cmd/Ctrl+C copies the
  main content when no text is selected, and Esc goes back or closes.
- Turn **Block details panel** off to go back to tap-to-expand and the long-press preview on touch
  screens.

---

## Tasks board

Open **Tasks** from the sidebar or Command Center. Use the host filter to choose which hosts to view together. On a multi-host board, each card and its details identify the host.

For regular tasks on a remote host (excluding sub-agents), write actions require the host to be online and writable, and card menus and keyboard shortcuts follow the same permissions.

- **Stop** requires client cancellation support and stops only that running task, leaving subtasks running.
- **Edit title** (R) requires a remote host that supports renaming.
- **Keep unread** (N) and automatic title updates (T) require host-targeted plugin RPC and an available Better Paseo installation on the task's host.
- **Mark as read** (U) requires the same remote plugin connection plus remote read-marking support on that installation.

When a remote host goes offline, task state already verified in the current session may stay visible for read-only viewing.

The board groups tasks by state: **waiting** (oldest wait first), **running** (longest first),
**to review** (finished unread, or failed), **done** (last 7 days by default, 50 at a time) and
**archived** (archived agents, and those of archived workspaces, in the same window). A parent
whose own turn has ended stays in running while a subtask still runs or waits, timed by their work;
a failed parent stays in to review.

The board is on by default. Its switch heads both tabs of the settings page, and the Tasks tab
follows it with a live preview of the board. Turned off, there is no sidebar entry or Command Center item, no agent
subscription, and the board's code is not fetched. On web and desktop, Cmd+Shift+Y (Ctrl+Shift+Y
off the Mac) opens the board by default. Change or clear **Open Tasks** in Paseo → Settings →
Shortcuts on supported clients. Existing custom or cleared shortcuts stay in Tasks settings
until you choose **Manage in Paseo**. Older clients keep the built-in recorder. Its options are listed under [Tasks board settings](#tasks-board-settings).

### Cards

- A card reads top to bottom: "project › workspace" with Paseo's project icon (its image, or the
  initial on the project's colour) and, on a subtask, a link to its parent, tagged when the parent
  is archived; the status mark and title, with the context ring at the top right while a turn
  runs; then pills: one agent pill (the provider's mark, the model and the thinking level), the
  branch with its ahead count in green, behind in orange and a dot for uncommitted changes, the
  folder or path, labels led by a tag in Paseo's label colour, and the linked PR. Model, branch,
  folder and path copy on a press. The footer holds the timer (a running turn's start, then how
  long it has run) and the card's buttons. Which fields show is set by **Card density**.
- Label colours follow Paseo's label definitions, and project icons are the ones Paseo shows in its
  sidebar.
- The status marks are Paseo's own sidebar marks. A failed card is tinted red. The timer of a
  finished turn comes from the turn's recorded end, so opening an old agent's tab does not stretch
  it, and a Claude turn that ended on an error (a session limit, an invalid key) counts as failed.
- **Open** opens the agent's tab; a question request reads **Open to answer**. On desktop and web it
  appears with the card's other buttons when the pointer rests on the card, and a double-click opens
  the tab too; on a tablet the buttons always show in a row under the timer, and on a phone Open ends
  the action bar. A subtask card adds **Open parent** beside Open when Paseo can open the parent tab;
  its parent link remains above. A parent carries a subtask pill with a count per status; pressing
  it lists up to eight rows at a time. Scroll for more or select a row to locate the child’s card.
- **Stop**, behind a Power icon, leads the buttons. It asks
  for a second press on web and in the system dialog on iOS and Android. A parent can stop alone or
  with its running children. On a waiting desktop card Stop moves to the menu and the details,
  leaving the footer to the request: tool, plan and mode requests can be allowed or denied on the
  card; a structured question request shows its prompt text in the card summary and opens the tab to
  answer.
- **Mark as read** takes Stop's place on a card in to review, finished or failed, in the unread
  green. It clears the agent's attention in Paseo and moves the card to done until the next
  prompt, unless a turn or sub-agent fails after it. **Keep unread** on a done card sends it back to
  the review lane.
- **Archive** on a regular review or done card archives the agent in Paseo. On a review
  card it sits between Mark as read and Open. An archived task has
  **Unarchive** where Open was, because Paseo cannot keep an archived agent's tab open for a plugin;
  Open returns once the task is back. If archiving the workspace removed its worktree and Paseo can recover the workspace, Unarchive has Paseo rebuild it first, as Paseo's own Restore does.
- **Ask to archive empty workspaces** in Tasks settings is off by default and saved on this device.
  After you archive the last agent, Tasks can ask separately about that agent’s workspace on the
  board’s own host. This requires a Paseo 0.23+ client and compatible host, a verified owner and
  a project workspace visible in agent history. Cancel or dismiss the
  prompt to keep the workspace. The task stays archived. Tasks checks for other agents (including
  hidden and background agents) and Paseo warnings before and after confirmation. It never forces
  an archive. Private helpers may be invisible. The check and archive are not atomic: an agent added
  after the last check could also be archived. Archiving can close terminals and remove the worktree
  and its files. Save your work first. If Paseo archives the workspace but leaves the directory
  behind, Tasks reports this without retrying.
- On desktop and web a right-click opens the card's menu: open the tab, rename it, update its title
  automatically, open the parent's tab or show the parent's card; copy its session ID, title,
  workspace or project; filter the board by its agent, project or workspace; Stop, Mark as read,
  Keep unread, Archive or Unarchive as the card allows. Each row shows its key (see
  [Filters, sort and keys](#filters-sort-and-keys)).
- **Automatically update title** generates a title without adding another card. Configure its
  provider, model and prompt under **Tasks board → Automatic titles**, then choose the action
  from an active card's right-click or long-press menu. The new title streams in on the card
  under a sweep of light as the model writes it; errors keep the original title and can be
  dismissed or retried. A manual title
  change during generation is preserved.
- Provider sub-agents (such as Claude Code’s Agent tool) have dashed cards with their parent’s
  project and labels. **Open** takes you to the parent’s conversation. Failed sub-agents move to
  review. Mark them as read individually or with their parent. Local sub-agent cards also support
  **Keep unread**, **Archive** and **Unarchive**. Archiving only changes the card in Better Paseo.
- Cards slide between lanes rather than jump, also when a filter changes; lanes ease as they
  collapse, expand or change width, and a lane's count rolls to its new value. Reduced Motion
  turns these off.

### Filters, sort and keys

- Filter by host, agent, label, project or workspace. Selecting a project includes all its
  workspaces. Search matches task details and first messages. Turn on **Full search** to include
  messages and reasoning from available conversations. Results appear as content loads.
- Double-click the space below the cards to collapse a lane. You can also double-click or
  double-tap an empty lane to collapse it.
- The bar ends with the done window (24h, 7d, ∞), switches for subtasks, the archived lane and
  groups with no tasks, the sort and the lane width; a pointer resting on a control shows
  what it does. With subtasks hidden, a subtask folds into its parent's card, but running, waiting
  and failed ones keep their own card unless the parent's card is in the same lane. Sort by
  workspace, project, branch, folder, title, created, updated, context or duration; the sort covers
  the cards already loaded.
- Keys on desktop and web: J/K or ↑/↓ within a lane, H/L or ←/→ across lanes, Enter opens the
  focused card's tab, / searches, ] toggles the sidebar, Esc backs out one layer at a time. On the
  focused or selected card, the letters its right-click menu shows run that row without opening
  the menu: A archives (or unarchives), U marks read, N marks unread, R renames, T updates the
  title, S stops, C/I/W/P copy, O opens the parent's tab when the card has focus, B shows the parent's card, F opens the
  filter rows. Shift+S and Shift+A switch subtasks and the archived lane. `.` or Shift+F10 opens
  the card's menu, Space shows or hides its details, E folds or unfolds the empty lanes, G switches
  groups with no tasks and `,` opens the Tasks settings.
- **Auto-collapse empty lanes** is off by default. Set it in Tasks settings, the desktop toolbar
  or the tablet view menu. The choice applies only to this device.

### Card details

A click or tap on a card opens it in the details. With no card chosen, the sidebar shows the lanes'
counts after the filters, with the filters summed up beside the total, and groups the board by
agent, label, project and workspace with their counts; a click on a group filters by it.

The header carries the status, title, model, thinking level, mode and labels, and the actions:
Open (or Open to answer for a question, first on desktop and last on touch), Stop, Mark as read
or Keep unread, and Archive or Unarchive. Then comes what the card needs first: the running turn (its clock ticking each second,
the session's total tokens with
the cached share for Claude Code and Codex, and the context), the pending permission, the error of
a failed run, or a summary of the last turn's time, cost and tokens. Then, with a waiting or failed
card putting Properties first:

- **First prompt** and the agent's **Last reply**, drawn as Markdown, each with Copy; a long
  one folds to four lines. Choose **View full conversation** to browse the conversation on the
  board, including image previews in user messages.
- **Subtasks**, drawn like Paseo 0.12's subagent rows: the agent's mark with the status on its
  corner (a green check for a finished child, an archive mark for an archived one), the title over
  model, thinking, mode and context, and counts per status above them. Ten show until the count line
  opens the rest.
- **Properties**: project with its icon, workspace and its kind; branch with ahead, behind and
  uncommitted changes; directory; PR; parent. Branch names and paths copy from their row; long
  paths fold their middle. An archived parent is tagged and offers **Unarchive**.
- **Usage**: context, a token mix chart, total cost and the last turn's time.
- **Activity**: created, last message, turn started or waiting, and the last update or failure.

Select a file link in the details sidebar to open a bottom drawer. Drag to resize it or close
it to return to the card. Remote files load from the task’s host.
The summary and file preview menus omit Quote and Add to chat.

On desktop, web, phones and tablets, choose **View full conversation** beside **Open** in the task
details toolbar to reply with Paseo’s composer. Opening the conversation can mark the task as read. **Open conversation** in
the header takes you to the agent tab. Hosts supporting the shortcut also show it in the top right
of the composer. Escape can interrupt a running agent, so use **← Messages** to return to the
summary.

### By screen size

| Board | Where the details go | Header |
| --- | --- | --- |
| Phone (Paseo's compact layout) | a sheet over the board that steps to the previous and next card of its lane, with Open or Open to answer and Stop or Archive, or the permission buttons, pinned at thumb height | one lane at a time behind tabs with lane counts; search and the archived-lane switch; the empty-groups switch and filters in a sheet |
| From 1,020pt | a sidebar beside the lanes; on desktop and web its edge drags its width, live | full filter bar |
| 784–1,020pt | a floating panel over the lanes, brought in by a card or the sidebar switch and put away by a click on blank lanes or Esc | full filter bar |
| Under 760pt (a foldable, a portrait tablet with Paseo's sidebar open) | a bottom sheet that opens at full height when you tap a card. Drag down, tap the backdrop or the close button, or press Esc to dismiss it; two columns from 640pt | one row: search and the archived-lane switch, plus a sheet with empty-groups, filters, sort, subtasks, done window and lane width |

Each form holds for 24pt past its edge, so a board resized across a threshold does not flip back
and forth. On a tablet or desktop board too narrow for its lanes, the lanes keep their width and
scroll sideways. On a phone a card draws a shorter set of fields (status, title, agent pill, timer
and buttons always; project, workspace, branch, the first label and subtasks as set; the context
ring above 80%; the folder, path, Git status, PR and project icon only in the details), with larger
type and targets, and **Use minimal cards on phones** trims it further.

If the app reconnects while the board is open, it comes back with its cards, lane and filters
instead of starting over.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-filters-dark.png"><img width="420" alt="11-inch iPad in portrait: a narrow Tasks board whose one-row header opened the filters, with subtasks, agents, labels, done range, lane width and sort" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-filters-light.png"></picture>

---

## Settings

The Version tab compares the installed Git revision with the version reviewed in the Paseo plugin directory and displays version numbers from the public revision map. You can check on demand, and when **Automatically check for updates** is on (the default), the daemon checks at most once every 24 hours even when no client is open. When a newer reviewed version is available, the board owner sees an update reminder on the Tasks board on desktop, including desktop web browsers. For releases with illustrated notes, you can open the summary and screenshots from that reminder or the Version tab.

Updates are never installed automatically. The Version tab lists release notes by version and provides the update command to copy, or on web and desktop with a macOS host, places the command in Terminal for you to review and run. A different revision does not by itself establish which is newer.

**Agent versions** on the same tab checks the Agent CLIs enabled on the host against their release source and offers a verified update command where it can find one.

**Settings → Plugins → Better Paseo**, page **Settings**. The page has three tabs: **Chat presentation**, **Tasks board**, and **Version**. The board enable switch sits at the top of the chat and Tasks tabs. On the chat tab a sample turn drawn with the timeline's own components follows every change:
beside the options on a wide window, above them elsewhere. The Read row's hover preview is drawn
open in it. On web and desktop a **Desktop / Mobile** switch draws the same turn at phone width
with iOS styling and the inline-code colour you picked. Options whose parent is off are dimmed,
options a platform cannot use are hidden there, and **Reset** asks for a second press.

**General → Enhance conversation timeline** is on by default. Off leaves the whole chat to Paseo and other plugins,
and hides Agent steps and the Tool calls, Spacing, Messages and Hover previews groups. The Tasks board and translation do not depend on it.

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-dark.png"><img alt="Settings page with its live preview" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-tools-dark.png"><img alt="Block text size setting with its live preview" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-tools-light.png"></picture>

| Group | Setting | Default | Effect |
| --- | --- | --- | --- |
| General | Enhance conversation timeline | On | Draws tool calls, reasoning, checklists, notices, compaction rows, prompts and replies with this plugin. Off leaves the whole chat to Paseo, so its Summary tool call display can fold tool calls. |
| General | Language | Follow Paseo | Sets the interface language for Settings, the Tasks board and plugin controls on the timeline to English, Simplified Chinese, Traditional Chinese, Japanese or Korean. Follow Paseo matches Paseo's language, or the device language when Paseo follows the system. Use Translation below to translate agent messages. |
| General | Open files with | System app | The app a file press opens on the daemon's host: the system app, or one of the editors installed there (Cursor, VS Code, Zed, Xcode, the JetBrains IDEs and others). Folders and anything that would run keep the system's reveal. See [Opening files](#opening-files). |
| General | Agent steps | Standard | Simple, Standard or Detailed; see [Agent steps](#agent-steps). At Simple the Tool calls group folds behind **Adjust anyway**. |
| Appearance | Accent colour | Theme | Follow the Paseo theme, or Rose, Claude, Amber, Jade, Zinc, Midnight, Ghostty, Violet or Pure black. Only the accent changes. |
| Appearance | Interface font | Follow Paseo | Paseo's interface font, Inter (web only, fetched from the daemon) or the system face. |
| Appearance | Inline code on mobile | Dark grey | Text colour of inline code on iOS and Android: Dark grey, Coral, Claude, Amber, Jade, Green, Midnight, Blue, Violet or Pure black. Web keeps its grey chip. |
| Code font | Monospace font | Follow Paseo | Choose Follow Paseo or Custom. Follow Paseo uses, in order: the host's font settings once Paseo shares them; on web and desktop, the monospace font and size from Paseo's Appearance settings; otherwise Paseo's default monospace. On iOS and Android, Custom lists faces the platform ships. |
| Code font | Custom monospace family | Empty | Only used when Monospace font is Custom. Web accepts a family name up to 200 characters and falls back through the monospace stack if unavailable; iOS and Android offer only platform families. |
| Code font | Code font size | Follow Paseo | Or 10–22px; lines are 1.5× the size. Applies to code, diffs, terminals and paths. |
| Tool calls | Block text size | 13px | 9–20px for tool rows, thoughts, checklists and notices. Text inside those blocks grows with it. Code, diffs and terminal output keep the code font size. |
| Tool calls | Row icons and labels | Icon | Icon, label (Bash, Read…) or both at the start of tool and thought rows. |
| Tool calls | File paths | Relative | Relative to the workspace, or absolute. Copying always gives the absolute path. |
| Tool calls | Open failed calls | Off | On, a failed call opens to show its error. A call you opened or closed yourself keeps your choice. |
| Spacing | Tight rows | On | Reduces the gap under a plugin row from 16pt to 4pt when another row follows. Rows Paseo already stacks are left alone. Turn off if rows overlap. |
| Spacing | Tight reply | On | Reduces the gap from 16pt to 4pt when a finished reply is followed by a plugin row, including a checklist. Turn off if they overlap. |
| Messages | Plugin markdown for replies | On | Off hands replies to Paseo, restoring its full footer and enabling host images and Paseo's file links. Mermaid diagrams work with plugin Markdown on. |
| Messages | Let genui render interactive replies | On | Hands replies with `ui`, `app`, `openui-lang`, `openui-pane`, `a2ui`, or `a2ui-pane` code blocks to another renderer. Without one, Paseo shows ordinary Markdown without the plugin reply footer. |
| Messages | Reply footer | On | The plugin footer under each completed turn's final reply: Copy, model, time, duration and Translate. Paseo 0.17.5 and later draw their own footer (Copy, Fork, duration) below it; turn this off to keep only Paseo's. |
| Messages | Select text in table cells | Off | Phones only: lets a long press inside a Markdown table cell select part of its text like a paragraph, turning off whole-cell selection gestures. |
| Messages | Tools left to other plugins | Empty | Tool names or MCP server names, separated by commas, whose calls Paseo or another plugin draws. |
| Messages | Site icons from Google | Off | When a linked site has no favicon of its own, ask Google's favicon service, which sends those domains to Google. Names that resolve to an intranet address are never sent, nor any behind a fake-IP proxy. |
| Messages | Page titles in link cards | On | Web and desktop: the link card shows the page's title, which the daemon reads; intranet names and addresses are never read. |
| Messages | Markdown style | Document | Document, Compact or Terminal (body in the code font). |
| Messages | Selection toolbar | On | Web and desktop: Copy and Add to chat on selected text; the bar closes on scroll. |
| Hover previews | Hover previews | On | Preview collapsed rows and paths on desktop hover; with block details off, long-press a collapsed row on a touch screen. |
| Hover previews | Block details panel (preview) | On | On a touch screen a tap opens a row's [details](#block-details) in a drawer or panel, and a long press shows the row's actions; on desktop the hover preview and right-click menu open the panel. Off, a tap expands the row and a long press previews it. |
| Hover previews | Preview text zoom | 100% | 60%–190% for [details](#block-details). Use the toolbar or pinch to adjust. |
| Hover previews | Delay | 1 s | 0–10 s, saved to tenths of a second, before the desktop preview opens. Web and desktop only. |
| Hover previews | Wrap lines | On | Wrap long lines in preview panels, including raw text in maximized code previews; turn off to scroll horizontally. |
| Hover previews | Line numbers | On | Show line numbers beside files, diffs and command output; diffs use the file's own line numbers. |

The Translation group on the same tab is described under [Translation](#translation); it has its own
reset, as Automatic titles does on the Tasks tab.

**Where settings live.** Preferences are stored by the daemon through the SDK's host-scoped settings
(record `presentation` in `shared/preferences-settings.ts`), so **every client connected to one
daemon shares them**: a change on the desktop shows up on iOS and the other way round. A value one
platform cannot draw is stored as chosen and degraded where it renders (a custom family becomes the
platform monospace on iOS and Android; Inter becomes the system face). On web, `localStorage` is
only a fast-start cache. The plugin asks the daemon for them as it loads, so the first rows
usually already use them; if they arrive later, rows draw with the cached value on web or the
defaults on iOS and Android, and switch once.

**Settings apply immediately.** Already displayed plugin items re-render as soon as local preference
state changes. The daemon stores the value and syncs it to other connected clients; reloading the chat
is not needed. **Open failed calls** uses the saved per-call choice when there is one, and otherwise
sets the call's initial state.

### Tasks board settings

The **Tasks board** tab draws sample agents in every lane and redraws them as each option changes;
on a wide page a **Desktop / Mobile** switch draws the board as a phone would. The record is
`tasks` in `shared/tasks-settings.ts`, except for options marked as device-only.

Automatic title settings use a separate host-scoped `title-generation` record. By default a title
comes from the card agent's own provider, model and thinking level; **Custom automatic title
model** picks another model from that host's providers instead (a fast one, such as DeepSeek Flash
or Haiku), and **Disable title thinking**, on by default, turns thinking off or to its lowest
level. Edit the prompt, then save. The default prompt requests
a short title in the user's language. **Optimize new task titles automatically** is off by default.
When enabled, it generates once as the AI starts the first message, using only its first 1000
characters. Replies and follow-up messages do not delay or change that input. Explicit or manually
edited titles are preserved. Starts missed during plugin downtime are not replayed; CLI/SDK
requests without a canonical first-message turn ID are skipped. Use the menu action to generate
from the conversation instead. Generation runs an ordinary agent in a background workspace,
attached to the original project but in a neutral plugin directory. It does not send a prompt to the original task. Reading a closed task's history can
reopen its provider session. Following the card's agent, the helper keeps the provider's configured
permissions, and the no-tools instruction is not a sandbox. With a custom model it runs in that
provider's sandbox or least permissive mode, every permission request is denied, and providers that
cannot be restricted are refused. Background history and ordinary hooks/notifications remain, and a
plugin or daemon shutdown can leave an unfinished background task. Normal completion archives
the helper workspace before renaming. The host must support background workspaces; no internal
agent API is required.

| Group | Setting | Default | Effect |
| --- | --- | --- | --- |
| Tasks board | Enable the Tasks board | On | Adds Tasks to the sidebar and the Command Center. Off, there is no entry, no agent subscription, and the board's code is not fetched. |
| Tasks board | Quickly open the Tasks board | Cmd/Ctrl+Shift+Y | Web and desktop: the shortcut that opens the board while Paseo is focused. Use Paseo → Settings → Shortcuts when available. Existing custom or cleared shortcuts stay here until you choose Manage in Paseo. |
| Tasks board | Show the archived lane | On | A lane after Done with archived tasks and those of archived workspaces, in the done window. Also a switch on the board's toolbar. Off, the board asks the daemon for no archived agent. Saved on this device only. |
| Cards | Card density | Standard | Minimal, Standard or Full sets every field switch at once; editing one switch makes it Custom. |
| Cards | Fields | Standard's set | Agent brand mark, model, thinking level, project, project icon, workspace name, branch, Git status, folder, full path, labels, linked PR, timer or finish time, context usage ring, plan capsule and subtask summary. Standard leaves Git status, full path and linked PR off; Minimal keeps model, thinking and the timer. |
| Cards | Labels shown | 2 | 1, 2, 3 or all before the rest fold into +N. |
| Cards | Title lines | 2 | 1–4 lines or all of a card's title. Saved on this device only. |
| Cards | Use minimal cards on phones | Off | On, phones draw the Minimal card whatever the density. |
| Sidebar | Sidebar style | Overview | Supported clients show lane counts and keep loading task history while the board is closed. Switch to Classic for a single row. Saved on this device only. |
| Sidebar | Sidebar entry count | Waiting · Running · Review | In Classic, show all three counts, Waiting only or none. Hidden by default on native phones. Saved on this device only. |
| Board | Done lane window | Last 7 days | Last 24 hours, last 7 days or all, for Done and Archived. The board's own window control changes only that board. |
| Board | Lane width | Default | Narrow (260–280pt), Default (300–340pt) or Wide (340–400pt) on desktop, web and tablets, the same choice as the board's lane width menu; a board too narrow for them scrolls the lanes sideways. Phones show one lane at a time and hide this option. Saved on this device only. |
| Board | Show subtasks | On | Off, subtasks fold into their parent's card; running, waiting and failed ones keep their own card unless the parent's card is in the same lane. Saved on this device only. |
| Board | Show all | On | The filters and the sidebar list every agent, label, project and workspace in Paseo, with 0 where the board has none, including Done and Archived. Also a switch on the toolbar. Saved on this device only. |
| Reset | Restore the Tasks defaults | — | Puts the card, board and sidebar options back; the board switch and automatic titles stay. Asks for confirmation. |

The Cards and Board groups each have their own reset (the Cards one also restores title lines and
minimal phone cards), and so do Automatic titles and Translation.

---

## Finding text

Paseo's chat find (Cmd+F on macOS, Ctrl+F on Windows and Linux) cannot reveal a row a plugin
draws. Better Paseo therefore takes the same key on desktop and web, including from the chat's
message box, and opens its own find bar over the chat. It searches everything rendered, including
tool cards and structured question transcripts: Enter for the next match, Shift+Enter for the
previous, Escape to close. It only sees loaded messages; scroll up to include older history.

On macOS Ctrl+F is never taken: in a text field it still moves the caret a character forward.

To use Paseo's native find for replies, which also searches unloaded history, turn off **Plugin
markdown for replies**. Paseo then draws replies and
prompts itself and Cmd+F (Ctrl+F on Windows and Linux) opens its own find. Tool, reasoning and
checklist cards stay with the plugin.

## Opening files

On web and desktop, hover over a local file link in a reply to see its name, path and size when available. Use the card to copy the path or open the containing folder.

![File preview for checkout-audit.md with its size, copy and folder actions, and path](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-file-preview.png)

On supported desktop clients, web links in chat can open in a browser beside the conversation and workspace files preview beside the conversation in Paseo's file panel. Paths support line numbers and ranges such as `index.ts:12` and `index.ts#L12-L20`. Markdown links can also jump to a heading.

- **Workspace file panels** preview images, PDFs, supported videos, Markdown up to 5 MiB, HTML up to 20 MiB and text up to 2 MiB. Supported workspace videos also open in Paseo's file panel on mobile clients.
- With **[Block details](#block-details)** enabled, you can preview text files including Markdown up to 2 MiB directly in chat on phones and tablets or when a file sits outside the workspace. Switch between rendered Markdown and source. Relative links resolve from the file's directory.
- **HTML** previews support up to 20 MiB, including embedded images, in both panels.

On desktop, the daemon opens or reveals a file on the daemon host only when a clicked file falls outside in-app preview, or when you choose **Open file**, **Open containing folder**, **Open in default app** or **Open in browser** from a file card, image viewer or preview toolbar. Paths resolve against the agent's working directory. **Open files with** picks an editor installed on that host, and **System app**, folders and executable files use the host system.

- On **macOS**, `open` opens a regular file in its default app and a folder in Finder. Apps, scripts, installers, files with an execute bit and files with no default app are only revealed in Finder (`open -R`), so a click never runs them.
- On **Windows**, Explorer selects the file or opens the folder.
- On **other systems**, `xdg-open` opens the file's directory or the folder itself. On a headless server or container without `xdg-open`, clicking copies the absolute path with a toast, matching touch devices.

On a touch device, pressing a file that cannot open in an in-app preview copies its path with a toast (see [Paths, copying and selection](#paths-copying-and-selection)), because the device cannot see the daemon machine's screen. Pressing a link to a missing file copies the link text.

Better Paseo never reads a path that names a network share or a Windows device. `\\host\share`,
`//host/share`, `\??\`, `\\?\` and `\\.\` are refused before the daemon touches the filesystem, for
image previews and open-file presses alike. Relative image previews still read that share, because
the preview sends the workspace directory separately. An open press is refused once the client has
turned the path into an absolute share path. A refused path stays plain text or an inert link.

---

## Documentation

- **[Installation Guide](docs/install.md):** Marketplace install, updates, Git tracking, and version requirements.
- **[Performance Benchmarks](docs/performance.md):** 220 serial replays across 11 scenarios comparing main-thread time, row render time, CLS, and JS heap.
- **[Known Limitations](docs/limitations.md):** Host constraints, SDK limitations, upstream workarounds, and compatibility.
- **[Troubleshooting](docs/troubleshooting.md):** Solutions for row spacing, search, turn timing, reconnection, and update issues.
- **[Development Guide](docs/development.md):** Project structure, Hermes build verification, and release workflow.

## Follow

Follow along for release updates and news:

- **Xiaohongshu:** [Profile](https://www.xiaohongshu.com/user/profile/63ba8f1d000000002702971c)
- **X (Twitter):** [@tlittlefan](https://x.com/tlittlefan)

## License

MIT
