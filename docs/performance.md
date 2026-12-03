# Performance Benchmarks

**English** | [简体中文](performance-zh.md)

[← Back to README](../README.md)

## Web

Measured on 2026-12-02 on a Mac Studio with an Apple M5 Max, 18 cores, 64 GB, macOS 27.0.1 and Xcode 27.1, against Paseo 0.18.2 (React Native 0.86; replies are still drawn by react-native-enriched-markdown). The Web export and the iOS Release simulator build were both built from the Paseo 0.18.2 source with the same row-timing probe as the earlier rounds, ported to 0.18.2 without changes to what it measures. The tested Better Paseo revision was 65cad852, a development revision 50 commits after the 1.8.0 release, built through the plugin install flow. On every run the bench confirmed that the host had loaded exactly this build, by the client-bundle hash in the file name of the host's cached plugin bundle. Web and iOS each covered the same 11 scenarios and fixtures as the previous round × 2 configurations (no plugin and Better Paseo) × 5 runs: 110 per platform, 220 total, serially with configuration order rotated by scenario. The clean bench daemon held one workspace and one agent. A batch started only on a quiet machine: no other build running and at least 90% CPU idle over a minute. A simulator from another session stayed booted but idle for the whole round, so another simulator counted as busy only when its processes used 2% CPU or more together; every run recorded it at 0%. Early in the Web batch, another session's build on the same machine contended with six Web runs (less than 85% idle in the five seconds before the run, or one-minute load above 8 when it finished). From 19:25, 12 minutes into the Web batch, every run also required at least 85% idle over those five seconds, and rustc, cargo and swiftc were added to the heavy processes that hold a run back. The six contended runs stay in the matrix. They were re-run once the machine was quiet again, but by then the machine as a whole had slowed (the reruns came out 10–45% above the matrix, and a small probe found both configurations about 40% slower), so the reruns are stored separately and excluded; substituting them changes one median (no plugin, mixed turn, 0.499 to 0.527 seconds) and no verdict. One-minute load at run completion ranged from 2.0 to 63.7 on Web (median 2.5; the high values are the contended runs) and from 2.0 to 6.7 on iOS (median 2.5). Web used Chrome 158.0.8127.88 at 1280×900. Tasks and Block details were enabled by default.

One row in every table comes from a separate batch. At 65cad852 the reply's Markdown was no longer told that a reply was still streaming, a slip from b3128cb2 that made code block streaming regress; 8b8c7bc7 restores the flag, and code block streaming was measured again at 8b8c7bc7 on 2026-12-03, five runs per configuration on Web and on iOS, interleaved in the same batch, on the same host build, simulator, daemon and gates. In that batch both configurations ran slower in absolute terms than in the matrix (no plugin: 25% on Web, 21% on iOS), with every run before it at 91–93% idle, so the cause is not visible contention. That row's verdict uses the ratio within its own batch; do not compare its absolute times with the other rows. The other ten rows of every table are the 65cad852 matrix. Two smaller differences: 8b8c7bc7 also contains two client changes unrelated to this scenario (touch-row actions and the Tasks details view), and the daemon listed one leftover agent besides the one being replayed.

Paseo 0.18 folds a completed turn into one summary row, so the host draws far fewer rows of its own. Without the plugin, Web main-thread time in the mixed turn, 20 file reads, large shell log, growing tool log and both reasoning scenarios fell 63–73% from the Paseo 0.13 round, and three scenarios that were lower with Better Paseo on 0.13 (mixed turn, 20 file reads, large shell log) are now even. Better Paseo's own times in those scenarios fell 58–75% over the same period. This round ran no host-versus-host control (0.13 and 0.18 clients interleaved), so that explanation rests on screenshots and row counts rather than a separate measurement.

![Web main-thread time](perf/readme/web-cpu.en.svg)

Whole-replay main-thread Task time versus no plugin: 6 lower, 4 even and 1 higher. A change under 10% is even; if both whole-replay times are below 0.5 seconds, it is also even. On the long reply, Task time was 18.984 seconds without the plugin and 2.221 seconds with Better Paseo, an 88% reduction. Code block streaming, from the separate batch, was 2.199 seconds against 3.746 (41% less). History replay is the one higher scenario: 0.681 seconds against 0.506 (34% more). Its no-plugin baseline is bimodal: single runs land near 0.42 or near 0.54 seconds, and three of the five landed high in this round, so the median and the percentage move with that split.

| Scenario | No plugin | Better Paseo | vs no plugin |
| --- | ---: | ---: | :--- |
| Code block streaming | 3.746 | **2.199** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;41% |
| Large diff | 0.164 | **0.177** | even |
| History replay | 0.506 | **0.681** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;34% |
| Long reply | 18.984 | **2.221** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;88% |
| Mixed turn | 0.499 | **0.492** | even |
| 20 file reads | 0.396 | **0.367** | even |
| Reasoning, prose | 0.886 | **0.448** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;49% |
| Reasoning, sections | 0.830 | **0.373** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;55% |
| Large shell log | 0.250 | **0.278** | even |
| Table streaming | 1.425 | **0.656** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;54% |
| Growing tool log | 0.560 | **0.481** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;14% |

Total timeline-row render time (host Profiler allRows.sum, milliseconds), versus no plugin: 7 lower, 1 even and 3 higher. On the long reply, row time fell from 10,418.4 ms to 207.9 ms (98% less). The code block streaming row comes from the separate 8b8c7bc7 batch (see above); the other ten rows are the 65cad852 matrix. The history-replay row is affected by the same bimodal baseline.

| Scenario | No plugin | Better Paseo | vs no plugin |
| --- | ---: | ---: | :--- |
| Code block streaming | 1,255.3 | **222.4** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;82% |
| Large diff | 9.0 | **12.7** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;41% |
| History replay | 95.1 | **134.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;41% |
| Long reply | 10,418.4 | **207.9** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;98% |
| Mixed turn | 47.9 | **51.7** | even |
| 20 file reads | 32.9 | **29.0** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;12% |
| Reasoning, prose | 130.3 | **4.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;96% |
| Reasoning, sections | 125.4 | **4.0** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;97% |
| Large shell log | 7.6 | **11.2** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;47% |
| Table streaming | 474.2 | **72.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;85% |
| Growing tool log | 21.2 | **14.6** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;31% |

## Streaming layout shift

Cumulative layout shift (CLS) for the same Web runs; lower is better and values are shown to six decimal places. The 0.5-second rule does not apply. Percentages can magnify tiny baselines, so read the absolute values too; values below 0.002 are generally hard to see. Where the host reading is exactly 0, no percentage can be computed and the cell shows only +. Versus no plugin: 3 lower, 3 even and 5 higher. Code block streaming, from the separate 8b8c7bc7 batch, is 0.030020 with Better Paseo (five runs 0.0296–0.0314) against 0.001284 without it: still higher, but down from 0.704206 at 65cad852 and close to the 0.031 of the Paseo 0.13 round. The other higher readings stay below 0.002. On history replay the host's own CLS rose to 0.394 on Paseo 0.18.2, and Better Paseo's 0.329 is now lower.

| Scenario | No plugin | Better Paseo | vs no plugin |
| --- | ---: | ---: | :--- |
| Code block streaming | 0.001284 | **0.030020** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;2238% |
| Large diff | 0.000000 | **0.001799** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| History replay | 0.394479 | **0.328854** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;17% |
| Long reply | 0.066701 | **0.026182** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;61% |
| Mixed turn | 0.095211 | **0.089403** | even |
| 20 file reads | 0.000000 | **0.001742** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| Reasoning, prose | 0.000000 | **0.000000** | even |
| Reasoning, sections | 0.000000 | **0.000000** | even |
| Large shell log | 0.000000 | **0.000983** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| Table streaming | 0.045697 | **0.010506** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;77% |
| Growing tool log | 0.000000 | **0.000983** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |

## iOS

Paseo 0.18.2 Release simulator build on an iPhone 17 Pro / iOS 26.5 simulator, cold-launched for every sample, with the React profiling renderer for the row probe. Paseo lays out Markdown on native threads, so the main iOS metric is whole-app-process CPU time over the replay. These simulator measurements do not establish physical-device performance. No sample crashed or had to be run again, and no iOS run was contended (88–91% idle before each run).

![iOS app CPU time](perf/readme/ios-cpu.en.svg)

Whole-app CPU time versus no plugin: 5 lower, 4 even and 2 higher. The code block streaming row comes from the separate 8b8c7bc7 batch (see above); the other ten rows are the 65cad852 matrix. On the long reply, the host used 27.95 seconds and Better Paseo 11.68 seconds (58% less). The frame probe recorded medians of 1,063 dropped frames on the host and 49 with Better Paseo, but the longest frame was 468.8 ms with Better Paseo against 200.5 ms on the host. Code block streaming is even (4.43 against 4.42 seconds in its batch). History replay used 1.26 seconds against 1.02 (24% more), and 20 file reads 1.21 against 1.09 (11% more, just past the 10% line). History replay is no longer bimodal on iOS with Paseo 0.18.2: all ten samples took 0.98–1.27 seconds, and both configurations had one long frame (medians 718.8 ms without the plugin and 873.8 ms with it). iOS seconds are still not comparable across rounds; compare the ratios within a round.

| Scenario | No plugin | Better Paseo | vs no plugin |
| --- | ---: | ---: | :--- |
| Code block streaming | 4.42 | **4.43** | even |
| Large diff | 0.37 | **0.40** | even |
| History replay | 1.02 | **1.26** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;24% |
| Long reply | 27.95 | **11.68** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;58% |
| Mixed turn | 1.31 | **1.32** | even |
| 20 file reads | 1.09 | **1.21** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;11% |
| Reasoning, prose | 2.38 | **1.19** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;50% |
| Reasoning, sections | 2.08 | **1.05** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;50% |
| Large shell log | 0.77 | **0.57** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;26% |
| Table streaming | 2.17 | **2.19** | even |
| Growing tool log | 2.05 | **1.66** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;19% |

JavaScript timeline-row render time (host Profiler allRows.sum, milliseconds), versus no plugin: 5 lower, 1 even and 5 higher; code block streaming is 16% lower (454.1 against 538.1 ms in its batch). The code block streaming row comes from the separate 8b8c7bc7 batch (see above); the other ten rows are the 65cad852 matrix. Paseo performs Markdown layout on native threads, so this JavaScript-only probe does not represent total app CPU.

| Scenario | No plugin | Better Paseo | vs no plugin |
| --- | ---: | ---: | :--- |
| Code block streaming | 538.1 | **454.1** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;16% |
| Large diff | 6.6 | **33.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;402% |
| History replay | 106.4 | **132.3** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;24% |
| Long reply | 15,083.8 | **1,374.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;91% |
| Mixed turn | 52.9 | **135.0** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;155% |
| 20 file reads | 38.8 | **74.2** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;91% |
| Reasoning, prose | 92.8 | **9.4** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;90% |
| Reasoning, sections | 86.8 | **7.3** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;92% |
| Large shell log | 9.0 | **27.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;200% |
| Table streaming | 237.0 | **245.8** | even |
| Growing tool log | 46.0 | **35.7** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;22% |

Green ⬆ is lower; red ⬇ is higher. Percentages use unrounded medians. `history-100` is a fixture name, not 100 actual provider turns; it is labelled “History replay”. `tool-expanded-streaming` performs no expand action and is labelled “Growing tool log”.

## Regressions in this round

The 65cad852 matrix measured two code block streaming regressions, Web CLS 0.70 and 35% more iOS app CPU. Both are fixed in 8b8c7bc7: b3128cb2 had stopped telling the reply's Markdown that it was still streaming, so every live reply rendered as if settled, re-highlighting its code on each chunk and, on iOS, drawing prose as native views. The re-measured row is in the tables above; its CLS, 0.030 against 0.0013, is still above the no-plugin baseline, as it was in the Paseo 0.13 round (0.031). The regressions that remain:

- **History replay higher on both platforms:** Web main-thread time 34% higher (0.681 against 0.506 seconds; the no-plugin baseline is bimodal, see above) and iOS app CPU 24% higher (1.26 against 1.02 seconds).
- **iOS long reply longest frame 469 ms** (five runs 447–512 ms), against 200.5 ms on the host and 47.9 ms for Better Paseo in the Paseo 0.13 round. Total app CPU did not change (11.68 against 11.76 seconds in that round), so the work is concentrated in one frame rather than larger overall. A follow-up diagnosis attributes most of this frame to the work Paseo 0.18.2 does when a turn settles: the plugin build from the October round also shows a longest frame of about 326 ms here on Paseo 0.18.2, against 47.9 ms on Paseo 0.13. The rest is not attributed.
- **More JavaScript heap:** 9.2–15.9 MB above no plugin, up from 5.1–13.2 MB (see [Memory comparison](#memory-comparison)).

<a id="method-and-limits"></a>
**Method and limits.** Web main-thread time is CDP TaskDuration for a whole replay; the row table is the sum of the host React Profiler row timings. iOS app CPU covers the whole process, including native threads; iOS row timings cover JavaScript work only. Every table uses the median of five runs per cell; percentage changes use unrounded medians. Changes under 10% are even; for whole Web replays, both sides below 0.5 seconds are also even. CLS has no 0.5-second floor; use its six-decimal absolute values because percentages can grow around near-zero baselines. iOS runs on a simulator, not a physical device. This round had no host-versus-host control, so differences from the Paseo 0.13 round mix host and plugin changes. The comparison with Beautiful Chat 42b61d8 was measured on Paseo 0.11.2 and was not repeated on 0.12, 0.13 or 0.18. Tasks and Block details were on by default. Separate A/B runs on Paseo 0.12, not repeated since, showed Tasks increased Web history-replay main-thread time from 0.885 to 0.941 seconds (+6%), and increased JS heap by about 1.3–2.1 MB across the paired fixtures; iOS history-replay app CPU changed about 2%. Turning Block details off reduced iOS JavaScript row time by 12–17% in three fixtures, while app CPU changed only about 2–4%. One known source of history-replay overhead is that each host agent update supplies a fresh `features` array even when it is unchanged, making the whole agent view and row-render callbacks render again whether Tasks is on or off; reported upstream as [getpaseo/paseo#7773](https://github.com/getpaseo/paseo/issues/7773) with a fix in [#7774](https://github.com/getpaseo/paseo/pull/7774), which is still open. Whether Paseo 0.18.2 still behaves this way was not re-checked.

## Where the time goes

- **Skip unchanged rows.** Semantic theme/data comparisons let unchanged cards skip rendering.
- **Parse replies incrementally.** Finished Markdown blocks are cached; only the growing tail is
  repaired. Long replies split into blocks that the native host can virtualize; Copy retains the
  full source.
- **Draw tool bodies on demand.** Collapsed rows do not mount their bodies. Completed code requests
  daemon highlighting; large code and terminal output render in batches with a Show all control.
- **Reduce continuous animation work.** The Web running dot uses CSS and stops for Reduced Motion;
  decorative shadows, blur and breathing loops are removed.
- **Send less on reconnect.** Paseo sends every plugin's client bundle again each time an app
  reconnects, and behind the relay a phone decrypts it in JavaScript. The install step minifies the
  client, and the Tasks board, its sidebar entry and its settings tab are a separate chunk (909 KB
  at 65cad852) fetched once per app launch while the board is on and never while it is off. When
  the split landed, the catalog on a Paseo 0.12 daemon fell from 1,977 KB to 722 KB; at 65cad852 on
  Paseo 0.18.2 the plugin's client bundle in the catalog is 1,076 KB. Brand marks and Inter are
  delivered on demand, and the client source stays ASCII for Hermes one-byte strings.

## Memory comparison

2026-12-02 Web production-profiling runs; each value is the median of five post-GC readings, from the same replay matrix as the main-thread table. This is JavaScript heap, not total process or app memory. Differences are Better Paseo minus no plugin, in MB; the 10% even rule does not apply. Better Paseo used 9.2–15.9 MB more heap across the listed scenarios (code block streaming, +9.2 MB, from the separate 8b8c7bc7 batch), up from 5.1–13.2 MB in the Paseo 0.13 round. Over the same period the minified client bundle grew from 740 KB to 1,101 KB and the Tasks chunk from 447 KB to 909 KB; the extra heap has not been attributed.

![Web JavaScript heap and DOM nodes](perf/readme/web-memory.en.svg)

| Scenario | No plugin | Better Paseo | Difference |
| --- | ---: | ---: | ---: |
| Code block streaming | 90.5 | **99.7** | +9.2 |
| Large diff | 83.0 | **97.4** | +14.4 |
| History replay | 91.5 | **107.4** | +15.9 |
| Long reply | 90.0 | **105.4** | +15.4 |
| Mixed turn | 84.1 | **98.9** | +14.8 |
| 20 file reads | 83.7 | **98.0** | +14.3 |
| Reasoning, prose | 83.7 | **96.8** | +13.1 |
| Reasoning, sections | 83.4 | **96.7** | +13.3 |
| Large shell log | 83.0 | **97.1** | +14.1 |
| Table streaming | 84.9 | **99.3** | +14.4 |
| Growing tool log | 85.1 | **101.0** | +15.9 |

Raw Web samples from this round are kept in the local, git-ignored docs/bench/2026-12-02-paseo-0182-65cad852 archive (not stored in git; see [development.md](development.md) regarding private repository media and raw measurement maintenance).
