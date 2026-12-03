# 性能测试报告

[English](performance.md) | **简体中文**

[← 返回 README](../README-zh.md)

## Web

2026-12-02 在 Mac Studio（Apple M5 Max、18 核、64 GB、macOS 27.0.1、Xcode 27.1）上对照 Paseo 0.18.2 测量；Paseo 0.18.2 基于 React Native 0.86，回复仍由 react-native-enriched-markdown 绘制。Web 导出和 iOS Release 模拟器构建都从 Paseo 0.18.2 源码构建，并带上与前几轮相同的行计时探针；探针移植到 0.18.2 时没有改变测量内容。Better Paseo 测试版本为 65cad852（1.8.0 正式版之后 50 个提交的开发修订），通过插件安装流程构建。每次跑次都按宿主缓存的插件 bundle 文件名里的客户端 bundle 哈希，核实宿主加载的正是这份构建。Web 和 iOS 各测与上一轮相同的 11 个场景和 fixture × 2 种配置（不开插件、Better Paseo）× 5 次：每个平台 110 次，共 220 次；串行执行，并按场景轮换配置顺序。bench daemon 使用干净的 home，测量期间只有 1 个 workspace 和 1 个 agent。每批只在机器安静时开始：没有其他构建在跑，一分钟内 CPU 平均空闲不低于 90%。另一个会话的模拟器全程处于启动状态但空闲，因此其他模拟器的进程合计占用 CPU 达到 2% 才算忙；每次跑次记录到的都是 0%。Web 批次前期，同一台机器上另一个会话的构建与 6 次 Web 跑次发生争用（开跑前 5 秒空闲低于 85%，或跑完时 1 分钟负载高于 8）。从 19:25（Web 批次开始 12 分钟后）起，每次跑次还要求开跑前 5 秒空闲不低于 85%，并把 rustc、cargo 和 swiftc 加入会阻止开跑的重进程列表。这 6 次跑次保留在矩阵中。机器恢复安静后重跑过一遍，但那时整台机器已经变慢（重跑值比矩阵高 10–45%，一次小探针测得两种配置都慢约 40%），所以重跑结果单独存放，不计入统计；换用重跑值只会改变一个中位数（不开插件的混合一轮，0.499 秒变为 0.527 秒），不改变任何判定。每次跑完时的 1 分钟负载，Web 为 2.0–63.7（中位数 2.5，高值来自争用的跑次），iOS 为 2.0–6.7（中位数 2.5）。Web 使用 Chrome 158.0.8127.88、1280×900。Tasks 看板和 Block details 均按默认设置开启。

每张表里有一行来自单独的一批。65cad852 上，回复的 Markdown 不再收到「仍在流式输出」的标记，这是 b3128cb2 引入的疏漏，导致代码块流式出现回退；8b8c7bc7 恢复了这个标记。2026-12-03 在 8b8c7bc7 上重测了代码块流式：Web 和 iOS 各两种配置 × 5 次，同一批内交错运行，宿主构建、模拟器、daemon 和闸门都与矩阵相同。这一批里两种配置的绝对值都比矩阵慢（不开插件 Web 慢 25%、iOS 慢 21%），每次开跑前空闲都在 91–93%，所以不是看得见的争用。这一行的判定使用本批内的比例，不要拿它的绝对值和其他行比较。每张表的其余十行都来自 65cad852 矩阵。另有两处小差异：8b8c7bc7 还包含两处与这个场景无关的客户端改动（触屏行操作、Tasks 详情页），daemon 里除了正在回放的 agent 还多列着一个遗留的 agent。

Paseo 0.18 会把已完成的一轮折叠成一行摘要，宿主自己画的行因此大幅减少。不开插件时，混合一轮、读 20 个文件、大段终端、工具日志增长和两个思考场景的 Web 主线程时间比 Paseo 0.13 那一轮下降 63–73%；其中在 0.13 上 Better Paseo 更低的三个场景（混合一轮、读 20 个文件、大段终端）现在记为持平。同期 Better Paseo 在这些场景的耗时也下降了 58–75%。本轮没有做宿主对照（0.13 与 0.18 客户端交替运行），这一解释依据的是截图和行数，没有单独的对照数据。

![Web 主线程时间](perf/readme/web-cpu.zh.svg)

整段回放主线程 Task 时间（秒）对比不开插件：6 项更低、4 项持平、1 项更高。差异不到 10% 记为持平；如果两边整段回放都不到 0.5 秒，也记为持平。长回复的 Task 时间是不开插件 18.984 秒、Better Paseo 2.221 秒，减少 88%。来自单独一批的代码块流式为 2.199 秒对 3.746 秒（少 41%）。唯一更高的是历史回放：0.681 秒对 0.506 秒（多 34%）。它的不开插件基线呈双峰：单次读数落在约 0.42 秒或约 0.54 秒，本轮 5 次中有 3 次落在高位，中位数和百分比都会随这个比例移动。

| 场景 | 不开插件 | Better Paseo | 对比不开插件 |
| --- | ---: | ---: | :--- |
| 代码块流式 | 3.746 | **2.199** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;41% |
| 大 diff | 0.164 | **0.177** | 持平 |
| 历史回放 | 0.506 | **0.681** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;34% |
| 长回复 | 18.984 | **2.221** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;88% |
| 混合一轮 | 0.499 | **0.492** | 持平 |
| 读 20 个文件 | 0.396 | **0.367** | 持平 |
| 思考散文 | 0.886 | **0.448** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;49% |
| 思考分节 | 0.830 | **0.373** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;55% |
| 大段终端 | 0.250 | **0.278** | 持平 |
| 表格流式 | 1.425 | **0.656** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;54% |
| 工具日志增长 | 0.560 | **0.481** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;14% |

同一批跑次的时间线行渲染总量（宿主 Profiler allRows.sum，毫秒），对比不开插件：7 项更低、1 项持平、3 项更高。长回复的行渲染从 10,418.4 毫秒降到 207.9 毫秒（减少 98%）。代码块流式一行来自 8b8c7bc7 的单独一批（见上文），其余十行来自 65cad852 矩阵。历史回放这一行同样受双峰基线影响。

| 场景 | 不开插件 | Better Paseo | 对比不开插件 |
| --- | ---: | ---: | :--- |
| 代码块流式 | 1,255.3 | **222.4** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;82% |
| 大 diff | 9.0 | **12.7** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;41% |
| 历史回放 | 95.1 | **134.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;41% |
| 长回复 | 10,418.4 | **207.9** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;98% |
| 混合一轮 | 47.9 | **51.7** | 持平 |
| 读 20 个文件 | 32.9 | **29.0** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;12% |
| 思考散文 | 130.3 | **4.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;96% |
| 思考分节 | 125.4 | **4.0** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;97% |
| 大段终端 | 7.6 | **11.2** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;47% |
| 表格流式 | 474.2 | **72.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;85% |
| 工具日志增长 | 21.2 | **14.6** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;31% |

## 流式布局偏移

同一批 Web 跑次的累计布局偏移（CLS，越低越好），保留六位小数。0.5 秒规则不适用。基线很小时百分比会显得很大，应同时看绝对值；低于 0.002 的读数通常不易看出来。宿主读数恰好为 0 时无法计算百分比，该格只显示 +。对比不开插件：3 项更低、3 项持平、5 项更高。来自 8b8c7bc7 单独一批的代码块流式，Better Paseo 为 0.030020（5 次在 0.0296–0.0314 之间），不开插件为 0.001284：仍然更高，但已从 65cad852 的 0.704206 降下来，接近 Paseo 0.13 那一轮的 0.031。其余更高的读数都低于 0.002。历史回放中，宿主自己的 CLS 在 Paseo 0.18.2 上升到 0.394，Better Paseo 的 0.329 反而更低。

| 场景 | 不开插件 | Better Paseo | 对比不开插件 |
| --- | ---: | ---: | :--- |
| 代码块流式 | 0.001284 | **0.030020** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;2238% |
| 大 diff | 0.000000 | **0.001799** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| 历史回放 | 0.394479 | **0.328854** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;17% |
| 长回复 | 0.066701 | **0.026182** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;61% |
| 混合一轮 | 0.095211 | **0.089403** | 持平 |
| 读 20 个文件 | 0.000000 | **0.001742** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| 思考散文 | 0.000000 | **0.000000** | 持平 |
| 思考分节 | 0.000000 | **0.000000** | 持平 |
| 大段终端 | 0.000000 | **0.000983** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |
| 表格流式 | 0.045697 | **0.010506** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;77% |
| 工具日志增长 | 0.000000 | **0.000983** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;+ |

## iOS

Paseo 0.18.2 Release 构建，iPhone 17 Pro / iOS 26.5 模拟器；每次样本都冷启动，行探针使用 React profiling renderer。Paseo 在原生线程上排版 Markdown，因此 iOS 的主要指标是整段回放期间整个 App 进程的 CPU 时间。这些模拟器测量不代表真机性能。本轮没有样本崩溃，也没有样本需要重跑；iOS 跑次没有发生争用（每次开跑前空闲 88–91%）。

![iOS App CPU 时间](perf/readme/ios-cpu.zh.svg)

整个 App 进程的 CPU 时间对比不开插件：5 项更低、4 项持平、2 项更高。代码块流式一行来自 8b8c7bc7 的单独一批（见上文），其余十行来自 65cad852 矩阵。长回复中宿主耗时 27.95 秒，Better Paseo 为 11.68 秒（减少 58%）。帧探针记录的掉帧数中位数分别为宿主 1,063 帧、Better Paseo 49 帧；但最长帧是 Better Paseo 468.8 ms，宿主 200.5 ms。代码块流式持平（本批 4.43 秒对 4.42 秒）。历史回放为 1.26 秒对 1.02 秒（多 24%），读 20 个文件为 1.21 秒对 1.09 秒（多 11%，刚过 10% 的线）。Paseo 0.18.2 上 iOS 的历史回放不再呈双峰：10 个样本都在 0.98–1.27 秒之间，两种配置都有一帧很长（中位数不开插件 718.8 ms、Better Paseo 873.8 ms）。iOS 的秒数仍不能跨轮比较，只看同一轮内的比例。

| 场景 | 不开插件 | Better Paseo | 对比不开插件 |
| --- | ---: | ---: | :--- |
| 代码块流式 | 4.42 | **4.43** | 持平 |
| 大 diff | 0.37 | **0.40** | 持平 |
| 历史回放 | 1.02 | **1.26** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;24% |
| 长回复 | 27.95 | **11.68** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;58% |
| 混合一轮 | 1.31 | **1.32** | 持平 |
| 读 20 个文件 | 1.09 | **1.21** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;11% |
| 思考散文 | 2.38 | **1.19** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;50% |
| 思考分节 | 2.08 | **1.05** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;50% |
| 大段终端 | 0.77 | **0.57** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;26% |
| 表格流式 | 2.17 | **2.19** | 持平 |
| 工具日志增长 | 2.05 | **1.66** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;19% |

JavaScript 时间线行渲染总量（宿主 Profiler allRows.sum，毫秒）对比不开插件：5 项更低、1 项持平、5 项更高；代码块流式少 16%（本批 454.1 ms 对 538.1 ms）。代码块流式一行来自 8b8c7bc7 的单独一批（见上文），其余十行来自 65cad852 矩阵。Paseo 在原生线程上排版 Markdown，所以这项 JavaScript 探针不能代表整个 App 的 CPU 开销。

| 场景 | 不开插件 | Better Paseo | 对比不开插件 |
| --- | ---: | ---: | :--- |
| 代码块流式 | 538.1 | **454.1** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;16% |
| 大 diff | 6.6 | **33.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;402% |
| 历史回放 | 106.4 | **132.3** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;24% |
| 长回复 | 15,083.8 | **1,374.8** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;91% |
| 混合一轮 | 52.9 | **135.0** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;155% |
| 读 20 个文件 | 38.8 | **74.2** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;91% |
| 思考散文 | 92.8 | **9.4** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;90% |
| 思考分节 | 86.8 | **7.3** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;92% |
| 大段终端 | 9.0 | **27.1** | <img src="perf/readme/arrow-down.svg" width="11" height="13" alt="worse">&ensp;200% |
| 表格流式 | 237.0 | **245.8** | 持平 |
| 工具日志增长 | 46.0 | **35.7** | <img src="perf/readme/arrow-up.svg" width="11" height="13" alt="better">&ensp;22% |

绿色 ⬆ 表示更低，红色 ⬇ 表示更高。百分比按未舍入的中位数计算。`history-100` 是 fixture 名称，不代表 100 个实际 provider turn，此处称“历史回放”。`tool-expanded-streaming` 不执行展开操作，此处称“工具日志增长”。

## 本轮的回退

65cad852 矩阵测到代码块流式的两项回退：Web CLS 0.70、iOS App CPU 多 35%。两者都已在 8b8c7bc7 修复：b3128cb2 不再告诉回复的 Markdown 它仍在流式输出，于是每条正在生成的回复都按已结束来渲染，每来一段就重新高亮代码，iOS 上还把正文画成原生视图。重测后的一行见上面各表；它的 CLS 为 0.030 对 0.0013，仍高于不开插件的基线，与 Paseo 0.13 那一轮（0.031）相当。仍然存在的回退：

- **历史回放在两个平台上都更高：** Web 主线程时间多 34%（0.681 秒对 0.506 秒；不开插件的基线呈双峰，见上文），iOS App CPU 多 24%（1.26 秒对 1.02 秒）。
- **iOS 长回复最长帧 469 ms**（5 次在 447–512 ms 之间），宿主为 200.5 ms，Paseo 0.13 那一轮的 Better Paseo 为 47.9 ms。App CPU 总量没有变化（那一轮为 11.76 秒，本轮 11.68 秒），说明是工作集中到了某一帧，而不是总量变多。后续诊断认为这一帧的大部分来自 Paseo 0.18.2 在一轮结束时做的工作：10 月那一轮的插件构建在 Paseo 0.18.2 上这里的最长帧也约为 326 ms，而在 Paseo 0.13 上是 47.9 ms。其余部分尚未归因。
- **JavaScript 堆更大：** 比不开插件多 9.2–15.9 MB，Paseo 0.13 那一轮为 5.1–13.2 MB（见[内存对比](#内存对比)）。

<a id="method-and-limits"></a>
**方法与边界。** Web 主线程时间是 CDP 记录的整段回放 TaskDuration；行渲染表为宿主 React Profiler 对各时间线行计时的总和。iOS App CPU 覆盖整个进程及原生线程，iOS 行渲染时间只覆盖 JavaScript。表中每格都是 5 次跑次的中位数，百分比按未舍入中位数计算。差异不到 10% 记为持平；Web 整段回放两边都不到 0.5 秒时也记为持平。CLS 不适用 0.5 秒门槛；基线接近零时百分比会放大，应看六位小数的绝对值。iOS 在模拟器上测量，不是真机。本轮没有做宿主对照，所以与 Paseo 0.13 那一轮的差异混合了宿主和插件两方面的变化。与 Beautiful Chat 42b61d8 的对比是在 Paseo 0.11.2 上测得，未在 0.12、0.13 和 0.18 重测。Tasks 和 Block details 按默认设置开启。在 Paseo 0.12 上单独做的 A/B（之后没有重做）显示，Tasks 使 Web 历史回放主线程时间从 0.885 秒升至 0.941 秒（+6%），对应样本的 JS 堆增加约 1.3–2.1 MB；iOS 历史回放 App CPU 变化约 2%。关闭 Block details 后，三个 iOS 场景的 JavaScript 行渲染时间减少 12–17%，App CPU 只变化约 2–4%。历史回放开销的一个已知来源是：宿主每次 agent 更新时，即使 `features` 没有变化，也会换成一个新的数组，导致整个 agent 视图和行渲染回调重新渲染；无论 Tasks 看板开或关都一样。已向上游报告（[getpaseo/paseo#7773](https://github.com/getpaseo/paseo/issues/7773)），修复见 [#7774](https://github.com/getpaseo/paseo/pull/7774)，目前仍未合并；Paseo 0.18.2 是否仍是如此没有重新核实。

## 时间省在哪里

- **跳过没有变化的行。** 按语义比较 theme 和 data，让没有变化的卡片跳过渲染。
- **增量解析回复。** 缓存已完成的 Markdown 块，只修补仍在增长的部分；长回复拆成块供原生宿主虚拟化，复制仍使用完整源码。
- **按需绘制工具正文。** 折叠的行不挂载正文；代码完成后再请求 daemon 高亮，大段代码和终端输出分批显示，并保留“显示全部”。
- **减少持续动画开销。** 网页运行圆点使用 CSS 动画，减少动态效果时静止；移除装饰性的阴影、磨砂和呼吸动画。
- **缩小重连交付。** App 每次重连，Paseo 都会把所有插件的客户端包重新发一遍；走中继时，手机还要用 JavaScript 解密。安装时插件会压缩客户端，Tasks 看板、它的侧边栏入口和设置标签拆成一个独立分块（65cad852 上为 909 KB），看板开启时每次启动 App 取一次，关闭时从不下载。拆分刚落地时，Paseo 0.12 daemon 上的插件清单从 1,977 KB 降到 722 KB；65cad852 在 Paseo 0.18.2 上，清单里的插件客户端包为 1,076 KB。品牌图标和 Inter 字体按需下发，客户端源码保持 ASCII，供 Hermes 按单字节保存。

## 内存对比

2026-12-02 的 Web 生产 profiling 跑次；每个数值是同一批回放中强制 GC 后 5 次读数的中位数。这是 JavaScript 堆，不是整个进程或应用的内存。差值为 Better Paseo 减不开插件，单位 MB；不适用 10% 持平规则。所有列出的场景里，Better Paseo 的堆多 9.2–15.9 MB（代码块流式 +9.2 MB 来自 8b8c7bc7 单独一批），Paseo 0.13 那一轮为 5.1–13.2 MB。同期压缩后的客户端包从 740 KB 增至 1,101 KB，Tasks 分块从 447 KB 增至 909 KB；多出的堆尚未做归因。

![Web JavaScript 堆与 DOM 节点](perf/readme/web-memory.zh.svg)

| 场景 | 不开插件 | Better Paseo | 差值 |
| --- | ---: | ---: | ---: |
| 代码块流式 | 90.5 | **99.7** | +9.2 |
| 大 diff | 83.0 | **97.4** | +14.4 |
| 历史回放 | 91.5 | **107.4** | +15.9 |
| 长回复 | 90.0 | **105.4** | +15.4 |
| 混合一轮 | 84.1 | **98.9** | +14.8 |
| 读 20 个文件 | 83.7 | **98.0** | +14.3 |
| 思考散文 | 83.7 | **96.8** | +13.1 |
| 思考分节 | 83.4 | **96.7** | +13.3 |
| 大段终端 | 83.0 | **97.1** | +14.1 |
| 表格流式 | 84.9 | **99.3** | +14.4 |
| 工具日志增长 | 85.1 | **101.0** | +15.9 |

本轮 Web 原始样本保存在本地被 git 忽略的 docs/bench/2026-12-02-paseo-0182-65cad852 归档中，不进入 git（关于私有媒体仓库与基准样本维护说明见 [development-zh.md](development-zh.md)）。
