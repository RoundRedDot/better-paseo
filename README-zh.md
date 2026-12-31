# Better Paseo

<img src="assets/icon.png" width="96" height="96" alt="Better Paseo 图标：浅紫圆角方块，三条时间线，中间节点为柠绿，白色消息条">

[English](README.md) | **简体中文**

![Better Paseo](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-cover-zh.png)

一个 [Paseo](https://paseo.sh) 插件，重新绘制 Paseo 中所有 agent 的聊天时间线，不论背后是哪家服务（Claude Code、Codex、Oh My Pi 等）：工具调用、思考、回复、提问、待办和错误都画成紧凑、按类型区分、带语法高亮的行，配色跟随当前的 Paseo 主题。它还加了一个 **Tasks** 看板，把多台主机上的 agent 按状态分列铺开。界面按手上的设备来画：手机上是可以双指缩放字号的详情抽屉和左右滑动的单列看板，pad 上是浮动面板、侧边面板，以及带详情侧栏或底部弹层的看板。下方实测对比时间线和 Paseo 原生时间线的性能表现与开销，完整数据见[性能测试报告](docs/performance-zh.md)。

截至 2026 年 12 月 30 日，[Better Paseo 插件页](https://paseo.sh/plugins/roundreddot/better-paseo)显示累计安装约 18,200 次。

| 时间线 · 62 秒 | 任务看板 · 53 秒 |
| --- | --- |
| [![播放时间线视频：在 iPhone 上从回复里打开截图查看器](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-timeline-phone.png)](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-timeline.mp4) | [![播放看板视频：iPad 看板上的实时泳道](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-tasks-pad.png)](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-tasks.mp4) |

时间线视频在 iPhone 上跟着一轮对话从计划走到回复，翻看回复里的截图，再在 iPad 的详情面板里打开回复链接的文件；网页端演示悬停文件链接查看大小和操作，以及把选中的两行表格复制为 PNG。看板视频在 iPad 看板上回答问题、在详情侧栏打开关联文件，再在 iPhone 上切换泳道并直接批准命令。

> Better Paseo fork 自 [ABorakati/beautiful-chat](https://github.com/ABorakati/beautiful-chat)，从 `42b61d8`（2026-09-23）接着开发。除 Eval、Ask、Task 和审批卡片外，Beautiful Chat 原有的卡片都还在；当前的 Paseo 不会把这几类内容交给插件（见[限制与兼容性](docs/limitations-zh.md)）。本文介绍这个 fork 新增的功能和它的性能表现。

> Paseo 客户端和 daemon 均需 `>=0.20.0`。运行 `paseo plugin install roundreddot/better-paseo` 可安装插件市场审核版本。本文档描述 `main` 分支，市场审核版本可能落后于 `main`。市场更新与跟踪 Git 分支的方法见[安装指南](docs/install-zh.md)。

## 1.12.0 更新说明

在 Android 和 iOS 上，向上翻看长对话、向下回到最新消息，或上下滑动任务看板时，卡顿和内容跳动都更少了。

- **性能优化** · 模拟 iOS 滚动时，设置读取调用减少 91.7%。在 500 张卡片的看板基准测试中，按标题筛选的计算耗时降低 32.8%。
- 新增繁体中文、日语和韩语界面，可跟随 Paseo 或单独设置。
- 可直接在看板上停止远程任务。共享看板会随权限变化更新，修复了已删除的卡片仍然显示、现有卡片意外消失的问题。
- 桌面端侧栏可以拉得更宽，分屏引用只会进入当前对话。Paseo 0.23 支持在主对话右侧打开网页。
- Antigravity 额度耗尽的任务会进入「待查看」。简洁模式也会显示问题，可以拖动调整回答框的高度。
- 桌面看板的更新提醒可打开图文详情。

### 链接与快捷键修复

- 在手机上长按回复中的网页链接即可复制地址。 ([#153](https://github.com/RoundRedDot/better-paseo/pull/153) BY [@bowenshi-ai](https://github.com/bowenshi-ai))
- 点击远程主机上的图片路径，可直接在客户端预览。 ([#156](https://github.com/RoundRedDot/better-paseo/pull/156) BY [@yJader](https://github.com/yJader))
- 工作区视频链接可在 Paseo 文件面板中打开。 ([#157](https://github.com/RoundRedDot/better-paseo/pull/157) BY [@cmjang](https://github.com/cmjang))
- 修复了 Markdown 链接和引用定义分处不同段落时无法打开的问题。 ([#155](https://github.com/RoundRedDot/better-paseo/pull/155) BY [@akashiceth](https://github.com/akashiceth))
- 关闭「区块详情」后，文件链接会交给系统默认应用打开。 ([#161](https://github.com/RoundRedDot/better-paseo/pull/161) BY [@LeaWron](https://github.com/LeaWron))
- 在聊天输入框或控件中操作时，不再误触看板快捷键。 ([#165](https://github.com/RoundRedDot/better-paseo/pull/165) BY [@lawzava](https://github.com/lawzava))

需要 Paseo 客户端和守护进程 0.20.0 或更高版本。

## 亮点

- **为手机和 pad 设计。** 手机上点按一行，它会在底部抽屉里打开，双指可以调字号；pad 上则是浮动面板或侧边面板。Tasks 看板在手机上一次显示一列，在 pad 上是多列泳道，配详情侧栏、浮动面板或底部弹层。见[手机与 pad](#手机与-pad)。

- **性能实测。** 对照 Paseo 0.18.2，Web 与 iOS 共串行回放 220 次（每格 5 次）；长回复的 Web 主线程时间从 18.984 秒降到 2.221 秒，减少 88%。历史回放开插件后更高，其不开插件的基线呈双峰。详见[性能对比](#性能对比)与[完整基准报告](docs/performance-zh.md)。

- **三档工作过程。** 默认的**标准**把一轮里读取、编辑、写入和命令收进一张工作卡片；**详细**给每个调用一条默认折叠的 26pt 行，摘要按类型生成，完成、滚进历史、重新挂载后展开状态都不会丢；**简洁**只保留对话和结果。见[工作过程](#工作过程)。
- **每个工具都有自己的图标。** Shell 行画出所运行的程序（101 个图标覆盖 209 个程序，从 `python` 到 `kubectl`），MCP 行画出所调用的服务（75 个服务，从 Linear 到飞书），其余调用按类型画。见[工具图标](#工具图标)。
- **区块详情。** 工具、思考、待办和代码块都能在面板里阅读，在标题栏前后切换本轮的各个区块，流式输出时跟随末尾。见[区块详情](#区块详情)。
- **逐块呈现流式回复。** Markdown 缓存已完成的块，持续修补增长中的代码和表格。
- **Tasks 看板。** 按状态（待输入、运行中、待查看、已完成、已归档）汇总所选主机上的 agent，标签颜色和项目图标与 Paseo 一致，卡片上就能停止、标为已读、归档、处理权限请求；详情里有本轮计时和 token、首条消息、最后回复消息、子任务和用量。见 [Tasks 看板](#tasks-看板)。
- **跟随 Paseo。** 字体、字号、颜色和语言默认跟随宿主；连接同一 daemon 的客户端共享聊天偏好，部分看板设置只保存在当前设备。
- **重连负担小。** 客户端以压缩后的形式下发，Tasks 看板只在开启时加载，Paseo 每次重连都要重发的插件清单从 1,977 KB 降到 722 KB（2026-10-23 改动合入时在 Paseo 0.12 daemon 上测得）。

---

## 手机与 pad

Paseo 在桌面、网页、iOS 和 Android 上运行的是同一个插件。Better Paseo 不是把桌面布局缩小，而是让每个界面按设备和可用空间选自己的形态。

**手指还是指针。** 插件看的是设备本身，而不是平台名称，因为 Electron 和手机 Safari 都自称 "web"。网页上，能悬停的精确指针算指针，粗指针算触控，带触屏的笔记本两者都算。iOS 和 Android 上一律按触控处理；触控板或鼠标第一次悬停在某一行上时（例如接了妙控键盘的 iPad），插件在这次会话里同时按指针处理。

| | 手机 | iPad 与 Android 平板 | 桌面与网页 |
| --- | --- | --- | --- |
| 工具行 | 28pt，点按区域 44pt | 26pt，点按区域 44pt | 26pt |
| 点按一行 | 打开它的[详情](#区块详情)；点行首图标在原地展开 | 同手机；接触控板时点击在原地展开 | 在原地展开；详情从悬停预览或行菜单打开 |
| 长按或右键 | 行菜单：复制、查看图片、打开详情、展开 | 同手机 | 右键打开行菜单 |
| 区块详情 | 底部抽屉，可双指调字号 | 最宽 760pt 的浮动面板，宽屏上是侧边面板 | 浮动或侧边面板；窄窗口里是抽屉 |
| Tasks 看板 | 一次一列，左右滑动或点带计数的列标签切换；点按卡片打开详情弹层 | 多列并排，每张卡片的按钮常驻；详情按看板宽度放在侧栏、浮动面板或底部弹层 | 同平板，按钮在悬停时出现，另有右键菜单、双击和快捷键 |
| 悬停预览 | 关闭区块详情时长按预览 | 同手机 | 悬停任意折叠行或路径 |

### 在手机上

- **适合拇指的行。** 在 Paseo 的紧凑布局里，工具行高 28pt，摘要按更窄的栏宽截断；每一行的点按区域扩到 44pt。点按打开这一行的详情，点行首图标在原地展开；展开时行头留在按下的位置，内容向下打开。
- **可以双指缩放的抽屉。** 区块详情从底部升起，高度贴合内容（最多屏幕的 58%），从把手可以拉到全高。在正文上双指捏合即可调字号，范围为 60%–190%；正文和代码一起变，手指下的那一行保持不动，捏合时会显示「字号」标记和「复原」。连接同一台主机的设备共用缩放比例。在标题栏上左右滑动可切换到上一个或下一个区块。
- **能横屏的地方。** Paseo 的 iOS 和 Android 应用让手机保持竖屏（Paseo 0.13 的应用配置里是 `orientation: "portrait"`）。在横过来的手机浏览器里，或任何宽至少 600pt、高不足 500pt 的窗口中，详情改成 400pt 宽的侧边面板，旁边的时间线仍然可读。
- **用手指选中。** iOS 上长按回复正文可以放置光标、拖动选区。表格里，连续点按两次选中一个单元格，按住某个单元格再横向、纵向拖动可以选中一片；松手后弹出复制菜单。
- **图片。** 全屏查看器以手指为中心缩放（0.25 到 8 倍），放大后可拖动平移，双击复位，上下拖动关闭。文件按钮显示为「复制路径」，复制文件的绝对路径，因为文件在 daemon 那台机器上。长按回复里的图片，会在图片角上弹出「复制路径」和「引用」；「引用」把路径写进输入框，agent 可以据此读取文件，没有输入框时改为复制路径。
- **单手看 Tasks。** 看板一次显示一列，顶部是带各列计数的标签（待输入、运行中、待查看、已完成，开启已归档泳道时还有已归档）；左右滑动或点按切换。各列是原生分页，所以除了第一列，横向滑动只会换列，不会打开 Paseo 的 agent 列表。卡片末尾是一排按钮，最右是「打开」，提问请求显示「打开处理」。点按卡片打开详情弹层，可以在同一列的卡片间前后切换，底部固定着「打开」或「打开处理」，以及卡片当前可用的「停止」「标为已读」「保持未读」或「归档」，权限请求则是「拒绝」和「允许」；停止前先弹系统对话框确认。弹层里链接的文本文件会在弹层上方打开。顶部保留搜索、已归档泳道和「筛选」；筛选弹层里有空分组和子任务开关、agent、标签、已完成时间窗口和排序，最后是带搜索的项目和 workspace，「重置」和「显示 N 个任务」固定在底部。

| 时间线 | 区块详情抽屉，正在双指缩放 | Tasks 看板 |
| --- | --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-timeline-dark.png"><img width="260" alt="iPhone：紧凑工具行，每行带程序或服务图标（Vitest、Playwright、ESLint、TypeScript、Sentry、GitHub、Linear），带代码块的回复和轮次信息栏，下方是 Paseo 的输入框" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-timeline-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-details-drawer-dark.png"><img width="260" alt="iPhone：屏幕底部的区块详情抽屉里是一次编辑的 diff，正在双指缩放，代码上方显示「Text size 16 · Reset」标记" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-details-drawer-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-dark.png"><img width="260" alt="iPhone：Tasks 看板顶部是带计数的列标签，当前是待输入列的两张卡片，各有允许、拒绝、停止和打开箭头" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-light.png"></picture> |
| **运行中卡片的详情** | **等待中卡片的详情** | **筛选** |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-dark.png"><img width="260" alt="iPhone：运行中卡片的详情弹层，顶部是「Running · 3 / 6」切换，有本轮计时和上下文，底部固定停止和打开" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-input-dark.png"><img width="260" alt="iPhone：等待中卡片的详情弹层，显示它请求运行的命令，底部固定拒绝、允许和打开箭头" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-sheet-input-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-filters-dark.png"><img width="260" alt="iPhone：Tasks 筛选弹层，有「Show groups with no active tasks」开关、agent 选项和带计数的标签选项，底部是重置和「Show 4 tasks」" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--mobile-tasks-filters-light.png"></picture> |

### 在 pad 上

- **用面板代替抽屉。** 宽度达到 600pt 时，详情以浮动面板打开，居中盖在聊天上方，最宽 760pt；达到 960pt 且聊天区在旁边还能留出至少 400pt 时，改为右侧的侧边面板，宽度为窗口的 36%（420–640pt）。在模拟器上，11 英寸 iPad 竖屏是浮动面板、横屏是侧边面板，13 英寸 iPad 竖屏就已是侧边面板；按同样的阈值，分屏后窗口窄于 600pt 时退回抽屉。Paseo 在 iOS 和 Android 上只给插件全屏模态层，所以点面板外面会关闭它（见[插件做不到的事](docs/limitations-zh.md)）。
- **先按手指的尺寸，再按指针的尺寸。** 用手指操作时，详情标题栏高 52pt、按钮 36pt，工具栏高 44pt。触控板悬停过某一行之后，它们缩到桌面的 44pt 和 36pt，点击在原地展开行，行的悬停操作也会出现；长按依然可用。
- **保留泳道的看板。** 平板上的 Tasks 看板沿用桌面布局。没有悬停可以唤出按钮，所以每张卡片在计时下方常驻一排按钮：运行中是「停止」，结束后是「标为已读」或「保持未读」以及「归档」，最右是「打开」；父任务可打开的子任务卡片还会在旁边显示「打开父任务」；停止前弹系统对话框确认。点按选中卡片查看详情。详情放在哪里取决于看板宽度：1,020pt 起排在泳道旁的侧栏（13 英寸 iPad 横屏），784pt 起浮在泳道上方，不足 760pt（11 或 13 英寸 iPad 竖屏、打开着 Paseo 侧边栏）时使用底部弹层。点按卡片时，弹层默认展开到最大高度，宽 640pt 以上时分两栏。看板窄于 760pt 时，顶部保留搜索和已归档泳道开关，以及「筛选」；筛选弹层里有空分组、过滤、已完成时间窗口、排序、子任务开关和泳道宽度；泳道保持自己的宽度、左右滚动，除了卡片，列标题和卡片间的空隙也能拖动滚动。

| 11 英寸竖屏：浮动面板 | 11 英寸横屏：侧边面板 |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-floating-dark.png"><img width="300" alt="11 英寸 iPad 竖屏：一次编辑的 diff 在区块详情浮动面板里，居中盖在时间线和 Paseo 侧边栏上方" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-floating-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-side-dark.png"><img width="440" alt="11 英寸 iPad 横屏：Paseo 侧边栏、时间线，右侧区块详情侧边面板里是一次编辑的 diff" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-details-side-light.png"></picture> |

| 13 英寸横屏：Tasks 与详情侧栏 | 13 英寸竖屏：Tasks 与详情弹层 |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-dark.png"><img width="440" alt="13 英寸 iPad 横屏：Tasks 看板的单行工具栏和泳道，每张卡片都有停止和打开，运行中列有一张虚线框的子代理卡片，右侧侧栏是一张等待中卡片的详情" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-sheet-dark.png"><img width="300" alt="13 英寸 iPad 竖屏：Tasks 看板的泳道里有虚线框的子代理卡片和待查看列中出错的卡片，下方是两栏的底部弹层，显示一张等待中卡片的详情，带停止、打开、允许和拒绝" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-sheet-light.png"></picture> |

快捷键、桌面悬停预览、按住 Command 添加表格选区，以及看板上的双击和右键菜单，只在网页和桌面上有；接了键盘的 iPad 也没有。

---

## 性能对比

测试版本为 `65cad852`（1.8.0 正式版之后 50 个提交的开发修订），2026-12-02 在 Mac Studio（Apple M5 Max、18 核、64 GB、macOS 27.0.1）上对照 Paseo 0.18.2 进行 220 次串行回放实测（覆盖 11 个典型场景；iOS 测试基于模拟器，不代表真机性能）。代码块流式一行改用 `8b8c7bc7` 的重测：`8b8c7bc7` 修复了这个场景在 `65cad852` 上的两项回退；重测来自 2026-12-03 单独一批，两种配置在那一批都更慢，判定使用该批内的比例；其余十行来自 `65cad852` 矩阵：

- **长回复 Web 主线程时间减少 88%：** 耗时从 18.984 秒降至 2.221 秒；11 个场景中 6 项更低、4 项持平、1 项更高。Paseo 0.18 会把已完成的一轮折叠成一行摘要，所以有几个场景原本由 Better Paseo 省下的时间，现在记为持平。
- **长回复 Web 时间线行渲染耗时减少 98%：** 宿主 Profiler 行渲染总量从 10,418.4 毫秒降至 207.9 毫秒。
- **iOS App CPU 综合表现：** 长回复 CPU 耗时减少 58%（从 27.95 秒降至 11.68 秒，掉帧中位数从 1,063 降至 49）；11 个场景中 5 项更低、4 项持平、2 项更高。
- **回退：** 历史回放在 Web 上主线程时间多 34%（0.681 秒对 0.506 秒；不开插件的基线呈双峰，单次落在约 0.42 秒或约 0.54 秒；宿主更新时频繁传递新数组为[已知开销来源之一](docs/performance-zh.md#method-and-limits)），在 iOS 上 App CPU 多 24%（1.26 秒对 1.02 秒）；iOS 长回复的最长帧为 468.8 ms，宿主为 200.5 ms。
- **流式布局偏移（CLS）：** 11 个场景中 3 项更低、3 项持平、5 项更高；除代码块流式（0.030 对 0.0013，来自 `8b8c7bc7` 那一批）外，Better Paseo 更高的读数都低于 0.002。
- **内存实测：** 覆盖 Web 各场景，Better Paseo 在 GC 后的 JavaScript 堆比不开插件多用 9.2–15.9 MB。

![Web 主线程时间](docs/perf/readme/web-cpu.zh.svg)

### 时间省在哪里

- **跳过没有变化的行。** 按语义比较 theme 和 data，让没有变化的卡片跳过渲染。
- **增量解析回复。** 缓存已完成的 Markdown 块，只修补仍在增长的部分；长回复拆成块供原生宿主虚拟化，复制仍使用完整源码。
- **按需绘制工具正文。** 折叠的行不挂载正文；代码完成后再请求 daemon 高亮，大段代码和终端输出分批显示，并保留“显示全部”。
- **减少持续动画开销。** 网页运行圆点使用 CSS 动画，减少动态效果时静止；移除装饰性的阴影、磨砂和呼吸动画。
- **缩小重连交付。** App 每次重连，Paseo 都会把所有插件的客户端包重新发一遍；走中继时，手机还要用 JavaScript 解密。安装时插件会压缩客户端，Tasks 看板、它的侧边栏入口和设置标签拆成一个 304 KB 的独立分块，看板开启时每次启动 App 取一次，关闭时从不下载：Paseo 0.12 daemon 上的插件清单从 1,977 KB 降到 722 KB。品牌图标和 Inter 字体按需下发，客户端源码保持 ASCII，供 Hermes 按单字节保存。

> [!NOTE]
> 完整测量方法、测试机环境、模拟器限制，以及覆盖 11 个场景的 Web / iOS / CLS / 内存全量对照表与已知限制，见独立文档 [性能测试报告](docs/performance-zh.md)。

---

## 时间线

封面、视频以及文件预览和选区导出示例使用 `65cad852`（1.8.0 正式版之后 50 个提交的开发修订）和 Paseo 0.18.2，画面来自 iPhone 17 Pro 和 11 英寸 iPad Pro 模拟器（iOS 26.5）上的 Release 构建以及 Paseo 网页客户端，使用示例 agent 和数据；均为模拟器和网页录制，不是真机画面。早期参考截图于 2026-10-26 至 27 日拍摄：桌面看板和时间线来自 `948b8720`，运行在网页版 Paseo 0.13.0 上；手机和 iPad 截图在 `8802deb8` 上拍摄或复核，来自 iOS 26.5 模拟器（iPhone 17 Pro、11 英寸和 13 英寸 iPad）上的 Paseo 0.13.0 Release 构建。`948b8720..8802deb8` 只改了手机上的搜索和筛选弹层，桌面截图里没有这些界面。卡片和设置截图来自离线 Web showcase，已在 `948b8720` 上复核，没有变化的沿用之前的截图。所有数据都是示例 fixture。其他截图默认浅色，并随阅读器主题自动切换深色。性能版本及测量条件见[性能对比](#性能对比)（完整测试报告见 [性能测试报告](docs/performance-zh.md)）。

以下功能都建立在 Beautiful Chat 已有的能力之上：按类型区分的工具卡片、Shiki 高亮、读图、打开文件，以及插件自己的查找栏。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--thread-dark.png"><img alt="完整的一轮对话，从上到下" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--thread-light.png"></picture>

### 工作过程

「工作过程」决定聊天里显示每一轮的多少内容。它在设置的「通用」分组里，也是 Paseo 输入框旁边的一个 pill，还可以用 `/bp-timeline` 命令切换（`1`、`2`、`3` 选择对应档位，不带参数则依次切换）；连接同一主机的所有客户端共用：

- **简洁：** 只看对话和结果。工具调用、思考、待办和上下文压缩行都隐藏；提问、计划、agent 通知和 Oh My Pi 的后台任务仍然显示。
- **标准**（默认）隐藏思考。开启「回复使用插件 Markdown」时，工作卡片汇总本轮的读取、编辑、写入和命令。点卡片上的失败次数可查看失败或取消的调用，包括退出码非零的命令。提问、计划、`apply_patch` 和子任务仍单独显示。运行中若没有可显示卡片的行，卡片会出现在聊天底部。
- **详细：** 每个调用、每段思考和每个待办都有自己的一行，见下文。

工作卡片的第一行「工作过程 · N 步 · M 次工具调用」会在详情面板里打开这一轮：先是这一轮的第一段思考，可以原地翻译，下面是按类型筛选的全部调用。「已编辑 N 个文件」一行带着本轮的 `+N −M` 和「查看变更」，后者打开第一个文件的改动；点这一行会列出各个文件。每个文件路径后有一个圆形徽标，显示本轮有几次调用编辑或写入了它，再后面是它自己的 `+N −M`。点路径会在详情面板里打开文件当前的完整内容，点行数只看本轮对它的改动；无法按文本显示的文件（没有工作区路径、超过预览上限、二进制或已删除），点路径也打开改动。关闭区块详情时，文件的改动在卡片下方展开。

### 工具行

大部分卡片读取的是 Paseo 交给每个插件的工具明细，所以不论调用来自哪个 agent 都能使用：读、写、编辑、Shell 和 Git 命令、搜索、抓取网页、子 agent、计划、MCP 调用（兼容 Claude 的 `mcp__server__tool`、Codex 的 `server.tool` 和 Oh My Pi 的 `server / tool` 三种写法），以及 Paseo 自己的工具。Paseo 以纯文本形式交来的调用，画成「标题 + 正文」的卡片。

Oh My Pi 的 `hub` 工具和它的 GitHub 设备调用按工具名识别，有专门的卡片；其他 agent 不会发出这些调用。在 Paseo 0.11 及以后，Oh My Pi 的 `eval`、`ask` 以纯文本调用形式交给插件，`task` 则作为子 agent 条目交来。`eval` 显示为「运行代码」，带输出和行数。已回答的 `ask` 画成提问卡片，每个问题显示选中的选项（没选的选项不会被记录）；插件只拿到选中值时显示为「已回答」行；等待中或被中断的 `ask` 仍是普通文本卡片。

其他几家服务的部分调用也按名称识别：

- **Antigravity：** `update_steps` 显示为「更新步骤」，带当前步骤和进度（2/4），正文用待办清单画出各步；`ask_question` 画成提问卡片，标出选中的选项，保留手写的回答；`call_mcp_tool` 交给 Paseo 时是一次 Shell 调用，插件把它画成 MCP 调用；`manage_task` 显示为「任务状态」「停止任务」或「列出任务」。清单和提问卡片都可以从工具栏切换到原始 JSON。
- **Codex：** Paseo 的监管通知（`agent_finished`、`agent_needs_permission`、`agent_closed`、`heartbeat` 等）画成和 Claude、Antigravity 一样的 agent 状态卡片，在每一档[工作过程](#工作过程)下都显示。
- **Claude 与 Paseo：** Claude 的 `Monitor` 显示为它的描述；Paseo 的计划任务和 workspace 工具有带数量的行；服务商包了一层的 Paseo 返回（Claude 的 `{ output }`、Antigravity 的摘要行）也能读出。

设置里的「交给其他插件的工具」可以填工具名或 MCP 服务名，用逗号分隔；这些调用和已知的 Bots 卡片一起交给 Paseo 或其他插件绘制。

- 每个调用默认是一条无边框的行，摘要按类型生成：命令、路径和行号范围、编辑的 `+4 −2`、退出码和耗时。行高 26pt，在 Paseo 的手机紧凑布局里是 28pt，并随「块字号」变化。用指针时点击在原地展开卡片；触控设备上点按改为打开它的[详情](#区块详情)，点行首的图标才在原地展开。
- 展开状态按调用（`agentId:callId`）记在组件之外，完成、滚进历史、重新挂载都不会丢。iOS 和 Android 上展开时行头留在按下的位置，内容向下打开。
- 单独成行的失败调用默认显示一行错误；打开「自动展开失败的调用」后，没有保存过展开状态的失败调用会自动展开。
- 每一行记住自己首次出现的时间，并行读取时先完成的那一行不会再换位置、改间距。
- 行首可显示图标、名称或两者都显示。长代码和终端输出先折叠到 12 行。
- 「块字号」可调整工具行、思考、待办和提示中的正文；代码、diff 和终端输出仍使用代码字号。
- Paseo 自己的工具带 Paseo 标识；agent 卡片和回复信息栏使用 agent 所属服务商的标识，不随所选模型改变。
- Oh My Pi 的 `hub` 工具每个操作都有对应卡片：进程、消息和任务快照。卡片只做展示，不带按钮，因为插件无法重启或取消任何东西。
- 不同 agent 发出的受支持提问调用，只要带结构化 `questions` 数据，就会显示分页问答记录，包括选项、已记录的回答和状态。「显示原始数据」可查看原始内容；这类卡片只展示记录，回答仍由 Paseo 处理。预览中的问题会自动换行，便于阅读。
- 前一轮的后台子 agent 还在汇报时，Paseo 0.12 可能把后面的工具行再画一份；插件会隐藏这些重复的行（见[插件绕开的 Paseo 问题](docs/limitations-zh.md#插件绕开的-paseo-问题)）。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--questions-dark.png"><img alt="带已记录回答的结构化提问记录" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--questions-light.png"></picture>

| Shell 与 Git | Read |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-bash-dark.png"><img alt="Shell 与 Git 工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-bash-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-read-dark.png"><img alt="Read 工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-read-light.png"></picture> |
| **Edit** | **Hub**（Oh My Pi） |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-edit-dark.png"><img alt="Edit 工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-edit-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--hub-dark.png"><img alt="Hub 工具调用（Oh My Pi）" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--hub-light.png"></picture> |

<details>
<summary>更多卡片：MCP、Paseo 工具、读图、代码块、<code>thinking</code> 工具</summary>

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-mcp-dark.png"><img alt="MCP 工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-mcp-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--paseo-dark.png"><img alt="Paseo 工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--paseo-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-thinking-dark.png"><img alt="思考工具调用" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-thinking-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-image-dark.png"><img alt="读图" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-image-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--syntax-dark.png"><img alt="代码块" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--syntax-light.png"></picture>

</details>

### 工具图标

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-icons-zh-dark.png"><img alt="工具行能画出的全部图标：上方是四条真实的 Shell 行和四条 MCP、agent 行，下方按用途分组排出 16 种工具类型、101 个 Shell 程序图标和 75 个 MCP 服务" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tool-icons-zh-light.png"></picture>

<sub>2026-10-25 在离线 Web showcase 中以 2 倍分辨率拍摄，代码为 `2490d376`。图里每个图标都由插件自己的查表逻辑解析，插件不认识的名字会让截图直接失败。</sub>

工具行开头的图标说明这次调用在操作什么，而不只是哪个工具发起的：

- **Shell 命令画出所运行的程序**：101 个图标覆盖 209 个程序，从 `python`、`cargo` 到 `kubectl`、`xcrun simctl`、`ffmpeg`。插件会跳过 Shell 的准备步骤和包装（`cd app &&`、`sudo`、`env`、`FOO=1`），去掉版本后缀和 `.exe`（`python3.12` 即 `python`，`pip3` 即 `pip`）；`npx` 这类启动器如果拉起的程序有图标，就画那个程序（`npx playwright test` 画 Playwright）。从 Shell 启动的编程 agent（`claude`、`codex`、`gemini` 等）画的是和它们 agent 行相同的服务商标识。不认识的程序保留终端图标。
- **MCP 调用画出所调用的服务**：75 个服务，按服务名忽略大小写和分隔符匹配，所以 Claude 的连接器（`claude_ai_Google_Calendar`）、本地服务（`linear-server`、`mcp-server-git`）以及 Codex、Oh My Pi 的写法都能认出来。Atlassian 的服务里，`confluence_*` 工具画 Confluence，其余画 Jira。不认识的服务保留插头图标。
- **其余调用按工具类型画**：Shell、读取、编辑与写入、搜索、抓取网页、Git、GitHub、子 agent、MCP、计划、思考、提问、Oh My Pi 的 hub、Paseo、纯文本，其他一律画扳手。
- 品牌标识是线条图标，用行内图标的颜色绘制，线宽与 Paseo 自己的 Lucide 图标一致（1.5），一轮里混着多种工具也像同一套图标。每个标识在某一行第一次用到时才由 daemon 下发，所以这些标识的图片数据不会进入 Paseo 每次重连都要重发的客户端包。
- 设置里的「行首标识」可以选择只显示图标、只显示工具名，或两者都显示。

<details>
<summary>全部 209 个 Shell 程序及其图标</summary>

| 分组 | 图标 | 程序 |
| --- | --- | --- |
| 语言与运行时 | Python 标识 | `python` `pip` `uv` `uvx` `poetry` `pytest` `ipython` `conda` `pipx` `ruff` `mypy` |
|  | Node.js 标识 | `node` |
|  | Deno 标识 | `deno` |
|  | Bun 标识 | `bun` `bunx` |
|  | TypeScript 标识 | `tsc` `tsx` `ts-node` |
|  | Lucide `Coffee` | `java` `javac` `jar` `mvn` `mvnw` `gradle` `gradlew` |
|  | Kotlin 标识 | `kotlin` `kotlinc` |
|  | Go 标识 | `go` `gofmt` |
|  | Rust 标识 | `cargo` `rustc` `rustup` |
|  | Lucide `Gem` | `ruby` `gem` `bundle` `bundler` `rake` `rails` `irb` |
|  | PHP 标识 | `php` `composer` |
|  | Swift 标识 | `swift` `swiftc` |
|  | C++ 标识 | `gcc` `g++` `clang` `clang++` `cmake` |
|  | C# 标识 | `dotnet` |
|  | Flutter 标识 | `flutter` `dart` |
|  | PowerShell 标识 | `pwsh` `powershell` |
| 包管理与构建 | npm 标识 | `npm` `npx` |
|  | pnpm 标识 | `pnpm` `pnpx` |
|  | Yarn 标识 | `yarn` |
|  | Lucide `Beer` | `brew` |
|  | Lucide `Hammer` | `make` |
|  | Vite 标识 | `vite` |
|  | webpack 标识 | `webpack` `webpack-cli` |
|  | Turborepo 标识 | `turbo` |
| 前端与框架 | ESLint 标识 | `eslint` |
|  | Prettier 标识 | `prettier` |
|  | Next.js 标识 | `next` |
|  | Nuxt 标识 | `nuxt` `nuxi` |
|  | Angular 标识 | `ng` |
|  | Astro 标识 | `astro` |
|  | Svelte 标识 | `sv` `svelte-kit` |
|  | Vue 标识 | `vue` |
|  | Tailwind CSS 标识 | `tailwindcss` |
|  | React Native 标识 | `react-native` |
|  | Expo 标识 | `expo` `eas` |
|  | Lucide `Atom` | `electron` `electron-builder` `electron-forge` |
|  | Django 标识 | `django-admin` |
|  | Laravel 标识 | `laravel` |
|  | Jupyter 标识 | `jupyter` `jupyter-lab` `jupyter-notebook` |
| 测试与浏览器 | Vitest 标识 | `vitest` |
|  | Lucide `FlaskConical` | `jest` `mocha` |
|  | Playwright 标识 | `playwright` |
|  | Puppeteer 标识 | `puppeteer` |
|  | Cypress 标识 | `cypress` |
|  | Storybook 标识 | `storybook` |
|  | Chrome 标识 | `google-chrome` `google-chrome-stable` `chrome` `chromium` `chromium-browser` |
|  | Postman 标识 | `postman` `newman` |
| Apple 与 Android | Apple 标识 | `xcodebuild` `xcrun` `pod` |
|  | Lucide `Smartphone` | `simctl` `serve-sim` `ios-deploy` |
|  | Android 标识 | `adb` `emulator` `avdmanager` `sdkmanager` |
| 云与部署 | AWS 标识 | `aws` |
|  | Google Cloud 标识 | `gcloud` `gsutil` |
|  | Azure 标识 | `az` |
|  | Vercel 标识 | `vercel` |
|  | Cloudflare 标识 | `wrangler` |
|  | Supabase 标识 | `supabase` |
|  | Firebase 标识 | `firebase` |
|  | Netlify 标识 | `netlify` `ntl` |
|  | Heroku 标识 | `heroku` |
|  | Stripe 标识 | `stripe` |
| 容器与基础设施 | Docker 标识 | `docker` `docker-compose` |
|  | Lucide `Container` | `podman` `podman-compose` |
|  | Lucide `ShipWheel` | `kubectl` `helm` `minikube` `kind` `k9s` |
|  | Terraform 标识 | `terraform` |
|  | Ansible 标识 | `ansible` `ansible-playbook` `ansible-galaxy` `ansible-vault` `ansible-inventory` |
|  | Nginx 标识 | `nginx` |
|  | Lucide `Server` | `ssh` `scp` `sftp` `rsync` `mosh` |
| 数据库与消息 | PostgreSQL 标识 | `psql` `pg_dump` `pg_restore` |
|  | MySQL 标识 | `mysql` `mysqldump` |
|  | MongoDB 标识 | `mongosh` `mongo` |
|  | Lucide `Feather` | `sqlite` |
|  | Redis 标识 | `redis-cli` `redis-server` |
|  | Kafka 标识 | `kcat` `kafkacat` `kafka-topics.sh` `kafka-console-consumer.sh` `kafka-console-producer.sh` |
|  | Prisma 标识 | `prisma` |
| CI 与监控 | Jenkins 标识 | `jenkins` `jenkins-cli` |
|  | CircleCI 标识 | `circleci` |
|  | SonarQube 标识 | `sonar-scanner` |
|  | Grafana 标识 | `grafana` `grafana-cli` |
|  | Prometheus 标识 | `prometheus` `promtool` |
|  | Lucide `Dog` | `datadog-ci` |
|  | Jira 标识 | `jira` |
| 代码托管、agent 与编辑器 | GitHub 标识 | `gh` |
|  | GitLab 标识 | `glab` |
|  | Paseo 标识 | `paseo` |
|  | Claude 服务商标识 | `claude` |
|  | Codex 服务商标识 | `codex` |
|  | Gemini 服务商标识 | `gemini` |
|  | OpenCode 服务商标识 | `opencode` |
|  | Cursor 服务商标识 | `cursor-agent` |
|  | Copilot 服务商标识 | `copilot` |
|  | Ollama 服务商标识 | `ollama` |
|  | Oh My Pi 服务商标识 | `omp` |
|  | VS Code 标识 | `code` |
|  | Vim 标识 | `vim` `vi` `gvim` |
| 常用工具 | Lucide `Globe` | `curl` `wget` `http` `xh` |
|  | Lucide `Search` | `rg` `grep` `find` `fd` `ag` |
|  | Lucide `Braces` | `jq` `yq` |
|  | Lucide `FileDiff` | `diff` `colordiff` `difft` |
|  | Lucide `Archive` | `tar` `zip` `unzip` `gzip` `gunzip` `7z` `xz` |
|  | Lucide `Clapperboard` | `ffmpeg` `ffprobe` |
|  | Lucide `ExternalLink` | `open` `xdg-open` |

</details>

<details>
<summary>全部 75 个 MCP 服务及其图标</summary>

匹配前，服务名会转成小写并去掉字母和数字以外的字符，所以 `Google_Calendar`、`google-calendar` 和 `googlecalendar` 是同一个名字。服务名包含表中的词即算匹配；带 `*` 的词只匹配开头，Git 和 Time 只匹配完整的名字，因此 `github`、`timeline` 不会误中。

| 分组 | 服务 | 图标 | 匹配的服务名 |
| --- | --- | --- | --- |
| 代码托管与 CI | GitHub | GitHub 标识 | `github` |
|  | GitLab | GitLab 标识 | `gitlab` |
|  | Git | Lucide `GitBranch` | `git`, `mcp-server-git`, `git-mcp` |
|  | Gitee | Gitee 标识 | `gitee` |
|  | Bitbucket | Bitbucket 标识 | `bitbucket` |
|  | Jenkins | Jenkins 标识 | `jenkins` |
|  | CircleCI | CircleCI 标识 | `circleci` |
|  | SonarQube | SonarQube 标识 | `sonar` |
|  | Ansible | Ansible 标识 | `ansible` |
| 项目与文档 | Linear | Linear 标识 | `linear` |
|  | Jira | Jira 标识 | `jira`, `atlassian` |
|  | Confluence | Confluence 标识 | `confluence`；Atlassian 服务里 `confluence_*` 开头的工具 |
|  | Notion | Notion 标识 | `notion` |
|  | Trello | Trello 标识 | `trello` |
|  | Asana | Asana 标识 | `asana` |
|  | Airtable | Airtable 标识 | `airtable` |
|  | Figma | Figma 标识 | `figma` |
|  | Sentry | Sentry 标识 | `sentry` |
| 沟通与邮件 | Slack | Slack 标识 | `slack` |
|  | 飞书 / Lark | Feishu 标识 | `feishu`, `lark` |
|  | 钉钉 | DingTalk 标识 | `dingtalk`, `dingding` |
|  | 企业微信 | WeCom 标识 | `wecom`, `wework`, `wechatwork`, `qywx` |
|  | Microsoft Teams | Teams 标识 | `teams` |
|  | Discord | Discord 标识 | `discord` |
|  | Telegram | Telegram 标识 | `telegram` |
|  | Gmail | Gmail 标识 | `gmail` |
|  | Zapier | Zapier 标识 | `zapier` |
| Google | Google Calendar | Google Calendar 标识 | `googlecalendar`, `gcal` |
|  | Google Drive | Google Drive 标识 | `googledrive`, `gdrive` |
|  | Google Maps | Google Maps 标识 | `googlemaps`, `gmaps` |
|  | YouTube | YouTube 标识 | `youtube` |
| 浏览器与设备 | Chrome | Chrome 标识 | `chrome` |
|  | Playwright | Playwright 标识 | `playwright` |
|  | Puppeteer | Puppeteer 标识 | `puppeteer` |
|  | Browserbase, browser-use | Lucide `AppWindow` | `browserbase`, `browseruse`, `browsermcp`, `browsertools` |
|  | iOS 模拟器 | Lucide `Smartphone` | `iossimulator`, `simulator`, `simctl`, `servesim`, `mobile*` |
|  | Xcode | Apple 标识 | `xcode` |
|  | Android | Android 标识 | `android`, `adb` |
|  | Computer use | Lucide `MousePointer2` | `computeruse`, `cuadriver` |
|  | Desktop Commander | Lucide `SquareTerminal` | `desktopcommander` |
| 云与数据 | AWS | AWS 标识 | `aws`, `bedrock` |
|  | Docker | Docker 标识 | `docker` |
|  | Kubernetes | Lucide `ShipWheel` | `kubernetes`, `k8s`, `kubectl` |
|  | Terraform | Terraform 标识 | `terraform` |
|  | Vercel | Vercel 标识 | `vercel` |
|  | Cloudflare | Cloudflare 标识 | `cloudflare` |
|  | Supabase | Supabase 标识 | `supabase` |
|  | Firebase | Firebase 标识 | `firebase` |
|  | Netlify | Netlify 标识 | `netlify` |
|  | Heroku | Heroku 标识 | `heroku` |
|  | Stripe | Stripe 标识 | `stripe` |
|  | PostgreSQL | PostgreSQL 标识 | `postgres` |
|  | MySQL | MySQL 标识 | `mysql` |
|  | MongoDB | MongoDB 标识 | `mongo` |
|  | SQLite | Lucide `Feather` | `sqlite` |
|  | Redis | Redis 标识 | `redis` |
|  | Kafka | Kafka 标识 | `kafka` |
|  | Elastic | Elastic 标识 | `elastic`, `kibana` |
| 监控与调试 | Grafana | Grafana 标识 | `grafana` |
|  | Prometheus | Prometheus 标识 | `prometheus` |
|  | Datadog | Lucide `Dog` | `datadog` |
|  | Postman | Postman 标识 | `postman` |
| 搜索与工具 | Brave Search | Brave 标识 | `brave` |
|  | Perplexity | Perplexity 标识 | `perplexity` |
|  | Tavily, Serper, SearXNG, Kagi, Exa | Lucide `Search` | `tavily`, `serper`, `searxng`, `kagi`, `exa*` |
|  | Fetch, Firecrawl | Lucide `Globe` | `fetch`, `firecrawl` |
|  | Context7 | Lucide `LibraryBig` | `context7` |
|  | Memory | Lucide `BrainCircuit` | `memory` |
|  | Sequential Thinking | Lucide `Lightbulb` | `sequentialthinking` |
|  | Time | Lucide `Clock` | `time`, `mcp-server-time`, `time-mcp` |
|  | Filesystem | Lucide `FolderOpen` | `filesystem` |
|  | EverArt | Lucide `Palette` | `everart` |
|  | Everything | Lucide `Blocks` | `everything` |
|  | OpenAI | OpenAI 标识 | `openai` |
|  | Paseo | Paseo 标识 | `paseo*` |

</details>

<details>
<summary>16 种工具类型</summary>

| 类型 | 图标 |
| --- | --- |
| Shell（`bash`、`shell`） | Lucide `SquareTerminal`，或程序自己的图标 |
| 读取 | Lucide `FileText` |
| 编辑、写入 | Lucide `Pencil` |
| 搜索 | Lucide `Search` |
| 抓取网页 | Lucide `Globe` |
| Git、worktree 准备 | Lucide `GitBranch` |
| GitHub | GitHub 标识 |
| 子 agent | Lucide `Bot`；agent 行画所属服务商的标识 |
| MCP | Lucide `Plug`，或服务自己的图标 |
| 计划 | Lucide `ListChecks` |
| 思考 | Lucide `Lightbulb` |
| 提问 | Lucide `MessageCircleQuestion` |
| Hub（Oh My Pi） | Lucide `Radio` |
| Paseo | Paseo 标识 |
| 纯文本 | Lucide `MessageSquare` |
| 其他 | Lucide `Wrench` |

</details>

### 思考与待办

- 思考行在「详细」档显示。思考只按真实结构（`**标题**` 和各级标题）分段，不再按空行编号。默认折叠，流式时行内实时预览当前标题。较长的段落折叠到四行，折叠控件和 Tasks 详情里的一样。
- 只有本机真的看到了思考的流式过程，才显示耗时；不做估算。
- 待办显示阶段名、每项状态、耗时，以及被阻塞的任务和原因。进度环显示已完成项，全部完成后会变为勾选标记。标题栏的窗口按钮会在浮窗中打开实时待办；使用时间线时浮窗保持打开，并始终跟随最新列表，长标题也可换行。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--reasoning-dark.png"><img alt="思考过程" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--reasoning-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tasks-dark.png"><img alt="待办清单" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--tasks-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--checklist-window-dark.png"><img alt="浮窗中的实时待办" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--checklist-window-light.png"></picture>

### 回复

- Markdown 由插件绘制：标题、列表、任务列表、引用、高亮代码块和本地图片。提供「文档」「紧凑」「终端」三种样式。
- 未标语言、标为 Markdown 或纯文本的代码块可在最大化预览窗口中打开，并在渲染后的 Markdown 和原始文本间切换、复制源码；原始文本视图使用「自动换行」设置。
- 表格有列线、表头底色和圆角外框；单元格比正文小一号、行距更紧，列宽按等宽数字和中文字宽估算。
- 每张表格左上角都有复制按钮。网页和桌面上，悬停（触屏上长按）会展开「复制为 Markdown」和「复制为图片」，后者复制表格画出来的样子；直接点按复制 Markdown 源码。iOS 和 Android 上点按复制 Markdown。
- 网页和桌面上双击单元格可选中其中的文字；iOS 和 Android 上对同一单元格连续点按两次即可选中。要选中一片单元格，按住某个单元格再横向、纵向拖动；用鼠标时，从一个单元格直接拖进另一个也可以。网页和桌面上，按住 Command（Windows 和 Linux 上是 Ctrl）再点按或拖过单元格，可以再加一片选区而不丢掉已有的；这时每片选区都沿用最后画的那片的列。松手后弹出菜单：选中一个单元格复制它的文字，选中多个则按表格顺序复制只含所选行列的 Markdown 表格，并带上这几列的表头。表格角落菜单始终提供「复制选中」，Paseo 允许插件向输入框写入文字时还会显示「添加到对话」。
- 每个已完成轮次会在最终回复下方显示独立信息栏，提供复制和时间；有数据时还会显示服务商标识、模型、思考等级和本轮实际耗时。悬停信息栏，或在触屏上点按模型或时间，可从底部弹出「轮次详情」面板：agent、模型、思考等级、开始和结束时间、耗时，以及输入、缓存和输出 token。用鼠标点按模型名称可复制，并会显示提示；触屏上在弹出的面板里复制；后续轮次运行时，已完成轮次的信息栏仍会保留。关闭「回复使用插件 Markdown」可恢复 Paseo 完整的信息栏和 Fork 操作。
- 点按回复中的本地图片进入全屏查看器。用左右箭头浏览这条回复里的上一张或下一张图片。
- 网页和桌面上，右键回复中的区块会弹出「复制」「引用」，开启[翻译](#翻译)时还有「翻译」；在选中的文字上右键，这些操作只作用于选中内容。只含图片的区块，「引用」会把图片文件附加到输入框，效果和粘贴图片一样。iOS 和 Android 上长按回复里的图片，可以「复制路径」和「引用」（见[在手机上](#在手机上)）。
- 代码块、Codex 卡片和提示卡片使用代码底色，顶部是紧凑的标题栏：标题，然后是一排图标操作，悬停时显示名称；开启翻译且卡片有可翻译的文字时，「翻译」也在其中。
- 完整的 `mermaid` 代码块由 Paseo 绘图，沿用宿主的源码查看和全屏操作；围栏尚未闭合且回复仍在生成时显示源码。
- 悬停或点按带头像的飞书 @ 提及可打开联系人卡片，并直接发起飞书聊天。卡片按实际资料显示部门、职位、别名、可复制的邮箱、所在地以及是否已离职，头像与资料均读取自任务所属主机本地的 Feishu bridge。
- 需要宿主图片和文件链接时，关闭「回复使用插件 Markdown」。

选中单元格后，在菜单中点「复制为图片」，即可复制这些行和表头；PNG 保留表格样式，四周透明。

![选中 Payment 和 Shipping 两行后复制出的 PNG，含四列表头](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-table-export.png)

| 表格复制菜单 | 选中单元格后的操作 |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-copy-menu-dark.png"><img alt="表格复制菜单" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-copy-menu-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-selection-dark.png"><img alt="选中表格单元格后的操作" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--table-selection-light.png"></picture> |

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-styles-dark.png"><img alt="文档、紧凑、终端三种 Markdown 样式" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-styles-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-preview-window-dark.png"><img alt="最大化窗口中的原始 Markdown 预览" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--markdown-preview-window-light.png"></picture>

### 图片

- 读图时画出文件本身：从文件头读出的尺寸和大小、按内容撑满的缩略图，以及一个显示/隐藏开关，切换时行头停在按下的位置。
- 全屏查看器支持按钮、滚轮或双指以指针为中心缩放（0.25 到 8 倍），拖动平移，双击复位；上下拖动、点背景、按 Esc 或 Android 返回键关闭。查看器的文件按钮在桌面上用默认应用打开图片，打开的是 daemon 那台机器上的文件（「Open in default app」，见[打开文件](#打开文件)）；在触控设备上改为「复制路径」，复制文件的绝对路径，因为文件在 daemon 那台机器上。读图卡片和回复里的图片打开的是同一个查看器，行为一致。桌面和网页上悬停工具栏按钮会显示名称，名称跟随插件设置的语言。
- 触控设备上点按图片行会打开查看器。在 iOS 和 Android 上，长按读图卡片的标题行也会打开它。
- 图片数据在第一次展开、预览或长按时从 daemon（`file.image`）读取。支持 PNG、JPEG、GIF、WebP、AVIF、BMP、ICO 和 SVG；超过 3MB 的文件只显示大小，不内联。
- 多个读图卡片引用同一张图片时，每个卡片都会显示它。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--shared-image-cards-dark.png"><img alt="两个读图卡片展示同一张图片" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--shared-image-cards-light.png"></picture>

### 悬停预览

桌面和网页上把鼠标停在折叠的工具行、思考行、图片或路径上，等待设定的延迟（0–10 秒）后弹出可滚动的预览。面板固定显示奇偶行底色，可开启换行和行号，也可移动、调整大小或最大化；待办标题栏可以把实时清单打开为浮窗，Markdown 代码块也有自己的最大化预览。若预览正跟随流式输出末尾，内容增长时会平滑跟随。打开区块详情时，预览标题栏多出「在面板中打开」。关闭区块详情后，在手机或平板上长按折叠的行，会在 Paseo 顶部栏和输入框之间打开同样的预览，可以拖动、调整大小，里面的文字也能选中。预览翻译期间内容会变暗，面板也会停在指针下方，不会跑开。

网页和桌面上，指针停在回复里的网页链接上会弹出链接卡片：网站图标和域名、网页标题和地址，带「在浏览器中打开」「复制链接」，开启翻译时还能翻译标题。标题由 daemon 读取网页获得（「链接卡片显示网页标题」），内网域名和地址不会读取。本地文件链接弹出的是文件卡片（见[打开文件](#打开文件)）。

### 路径、复制与选中

- 路径相对工作区显示，过长时在中间省略、保留文件名；worktree 的主仓库以名称显示。从行或菜单复制路径时得到的是绝对路径。
- 复制统一走宿主的 `copyText`，在 iOS 和 Android 上同样可用：桌面悬停、触控设备上的行菜单（长按），或 `⋯` 菜单。纯文本代码块可换行，并带复制按钮。
- 网页和桌面上，在卡片里选中文字会出现「复制」和「添加到对话」，开启[翻译](#翻译)时还有「翻译」；「添加到对话」把选中内容作为引用放进输入框，选自代码时放成代码块。页面滚动时工具栏会收起；当前没有可见输入框时，「添加到对话」会改为复制选中内容。
- 触控设备上，点按回复正文里的路径会复制显示出来的文字，点按工具行里的路径复制绝对路径（文本文件则改为在详情面板中打开，见[打开文件](#打开文件)）。在任何设备上，链接指向的文件已不存在时，会复制按下的文字。
- 在 iOS 和 Android 上，长按回复里的网页链接会复制它的地址并给出提示；点按则打开链接。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--selection-actions-dark.png"><img alt="选中文字后出现复制和添加到对话操作" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--selection-actions-light.png"></picture>

### 提问气泡

提问由 Paseo 绘制，保留原生的图片、附件和回退菜单。

### 错误与系统消息

- agent 报错时画成一张提示卡片，显示错误信息。
- Oh My Pi 会把任务结果、转发的消息和提醒包在 `<system-notice>`、`<irc>` 等标签里，作为消息文本发出，Paseo 把它们当成回复。打开「回复使用插件 Markdown」时，插件把这些画成系统卡片（标题，加上 agent、状态、耗时等小标签，以及其余正文），而不是原样显示 XML。

Paseo 仍会绘制原生权限提示，并负责允许和拒绝操作。agent 操作卡片还可以只读显示子 agent 的待处理权限或结构化问题；请在对应 agent 的聊天里回答。

### 语言

插件界面提供英文、简体中文、繁体中文、日语和韩语五种语言。「语言」设为「跟随 Paseo」时，界面跟随 Paseo 的语言设置，Paseo 跟随系统时按设备语言匹配，其他语言环境回退为英文。你也可以在设置中直接指定其中一种。

界面语言作用于设置页、Tasks 看板以及时间线上插件自身的控件文字，包括悬浮提示、复制菜单、通知提示、详情面板、思考步骤摘要、回复信息栏、轮次详情、问答记录、状态词和图片查看器按钮名。其余无障碍标签和 agent 输出的内容保持原文。需要把消息或工具输出译成其他语言阅读时，可在[翻译](#翻译)中按需翻译。

### 翻译

翻译默认关闭，也不会自动进行：按下「翻译」之前不会翻译任何内容，译文出现在原文旁，原文保持不变。在设置页的「翻译」分组里开启，并选择翻译方式：

- **免费翻译：** 公开的机器翻译接口（微软、Google、腾讯交互翻译或 Yandex，或者依次尝试的「自动」）。无需 Key，由当前设备直接发出请求。
- **OpenAI 兼容：** 填写自己的 API 地址、Key 和模型，由 daemon 发送文本，支持流式显示译文，可修改 Prompt。
- **Agent：** 使用 Paseo 已登录的服务商。它需要能启动不带工具的 helper agent 的 Paseo 版本，在此之前显示为暂不可用。

目标语言默认跟随界面语言，也可以另选。「翻译」出现在回复区块旁和它的右键菜单里、思考上、选中文字工具栏和详情面板的右键菜单里（网页）、悬停预览和全屏预览中，以及提问、提示、表格、待办等卡片的标题栏上。

---

## 区块详情

区块详情从它所在的行打开：触控设备上点按；桌面和网页上，选悬停预览里的「在面板中打开」，或行菜单（右键）里的「打开详情」。工具行、思考行、活动行、待办行和代码块都能打开详情；图片行打开的是图片查看器。再点一次已打开的那一行，会关闭面板。工作卡片的步骤和文件改动、从链接打开的文本文件（见[打开文件](#打开文件)）也显示在这个面板里。在面板里按下的链接会叠在当前视图上：标题栏的「返回」、Esc 或 Android 返回键回到它之前的视图，高度、宽度和滚动位置都保持原样；没有可返回的视图时才关闭面板。

形态跟随窗口变化，窗口在新尺寸上停一会儿才切换，切换时保留当前区块、滚动位置和换行设置：

| 窗口 | 形态 |
| --- | --- |
| 宽度不足 600pt | 带遮罩的底部抽屉，全宽 |
| 宽至少 600pt、高不足 500pt（横过来的手机浏览器；Paseo 应用让手机保持竖屏） | 侧边面板，400pt 宽 |
| 600–960pt，或更宽但放不下侧边面板 | 居中盖在聊天上方的浮动面板，最宽 760pt |
| 960pt 起，且聊天区在旁边还能留出至少 400pt | 右侧的侧边面板，宽度为窗口的 36%（420–640pt） |

每个切换点都留有 16pt 的余量，窗口在临界宽度附近调整时不会来回跳。网页上的浮动面板和侧边面板不是模态的：后面的行仍可操作，侧边面板的左边缘可以拖动调宽。iOS 和 Android 上每种形态都是模态层；浮动面板和侧边面板点外面即关闭，Android 的返回键可以关闭任何一种。

- **标题栏。** 行的图标、最多四行的标题、区块状态、耗时和它在本轮中的位置，以及上一个、下一个和关闭。触控设备上在标题栏上左右滑动可切换区块；滑到已加载的最早区块再往回滑，会请求更早的行。时间线会把当前打开的行滚到可见位置并做标记。
- **工具栏。** 换行、字号（减小、当前字号（点按即复原）、增大）、内容自带的控件（合并行或提问的翻页、渲染或原文）、该工具的复制操作和全屏。放不下的复制项收进「更多」，第一个复制项始终可见。流式输出中的区块会跟随末尾，向上滚动后出现「回到最新 · N 行新输出」按钮。
- **抽屉。** 高度贴合内容，最多屏幕的 58%，运行中的区块会把它撑到这个上限。点把手在贴合高度和全高之间切换；可以拖动把手或标题栏，正文滚到顶部后继续下拉也能拖动。从贴合高度往下拖即关闭，从全高快速下滑也会关闭。
- **预览文字缩放。** 默认 100%，正文和代码分别沿用对话中的字号，标题沿用文档样式。点击 A− 或 A+ 每次缩小或放大 10 个百分点，范围为 60%–190%。点击百分比可恢复默认。标题栏和工具栏大小不变。
- 网页和桌面端支持 +、− 和 0。iOS 和 Android 支持双指捏合，手指下的那一行保持原位。长文本在松手时一次性重新排版。连接同一台主机的设备共用缩放比例。旧版默认字号 13 和 14 对应 100%，其他字号以 14 为基准换算到最接近的档位。
- **行菜单。** 长按或右键打开行菜单：先是该工具的复制项，然后是查看图片、打开详情和在时间线中展开或收起。
- **选中的文字（网页和桌面）。** 在面板里选中文字后右键，可以「复制」，开启翻译时还能「翻译」。
- **快捷键（网页和桌面）。** ← 和 → 切换区块，`[` 和 `]` 在合并行内翻页，W 换行，R 渲染，F 全屏，+ 和 − 调整字号、0 复原，没有选中文字时 Cmd/Ctrl+C 复制主要内容，Esc 返回或关闭。
- 关闭「区块详情面板」即可在触控设备上恢复点按展开和长按预览。

---

## Tasks 看板

从侧边栏或 Command Center 打开 **Tasks**。用主机筛选器选择要一起查看的主机，多主机看板会在卡片和详情里标出来源。

对于远程主机上的普通任务（不含子 agent），执行写操作要求该主机在线且有写入权限，菜单与快捷键共用同一套判断。

- **停止**要求客户端支持取消操作，仅停止当前运行的任务，子任务继续运行。
- **编辑标题**（R）要求远程主机支持改名。
- **保持未读**（N）和**自动更新标题**（T）要求客户端支持定向插件 RPC，且任务所属主机已启用可用的 Better Paseo。
- **标为已读**（U）除上述远程插件条件外，还要求对端 Better Paseo 支持远程已读标记。

远程主机掉线时，当前会话中已校验的任务信息可能保留供只读查看。

主机所有者可用「+ 快速创建任务」（空间不足时在工具栏菜单中）启动新 agent。筛选单台主机时，任务在该主机上启动；显示多台时，请先选择目标主机。远程启动需要客户端支持指定主机的插件 RPC，且目标主机已安装 Better Paseo。看板能确认所有者身份时，会在同一连接内记住已就绪的工作区、服务商和模型。每次仍需手动选择模式（如有）。输入提示词，点击「开始任务」或按 Cmd+Enter（非 Mac 用 Ctrl+Enter）。单按 Enter 换行。

看板只提交一次。Paseo 可能在重连后完成创建，请先查看看板，避免重复创建。重新打开「快速创建任务」可找回仍保留的未确认提示词。启用账户的主机在完全重连后不会保留提示词。

看板按状态分列，**待输入**（等得最久的在上）、**运行中**（跑得最久的在上）、**待查看**（跑完未读或失败）、**已完成**（默认最近 7 天，每次加载 50 条）和 **已归档**（同一时间窗口内已归档的 agent，以及已归档 workspace 里的 agent）。父任务自己这一轮结束后，只要还有子任务在运行或等待，它就留在运行中，计时按子任务的工作算；失败的父任务留在待查看。

看板默认开启。设置页两个标签最上面都有它的开关，「任务看板」标签里开关下方是看板的实时预览。关闭后侧边栏和 Command Center 都没有入口，不订阅 agent，也不下载看板的代码。网页和桌面上按 Cmd+Shift+Y（非 Mac 上是 Ctrl+Shift+Y）打开看板；支持原生快捷键的客户端可在 Paseo 设置 → 快捷键中修改或清除「打开任务」。已自定义或清除的快捷键仍由插件管理，直到你选择「改用 Paseo 管理」。旧客户端沿用插件的快捷键设置。具体选项见[任务看板设置](#任务看板设置)。

### 卡片

- 卡片从上到下：带 Paseo 项目图标（项目的图片，或项目颜色上的首字母）的「项目 › workspace」，子任务还有指向父任务的链接，父任务已归档时带标记；状态图标和标题，运行中的一轮右上角有上下文占用环；然后是一行 pill：一个 agent pill（服务商标识、模型和思考等级）、分支（领先数绿色、落后数橙色，有未提交改动时显示一个圆点）、文件夹或路径、以 Paseo 标签颜色的标签图标开头的标签，以及关联 PR。点按模型、分支、文件夹和路径即可复制。底栏是计时（运行中的一轮先显示开始时间，再显示已运行多久）和卡片的按钮。显示哪些字段由「卡片信息密度」决定。
- 标签颜色按 Paseo 的标签定义，项目图标就是 Paseo 侧边栏里的图标。
- 状态图标就是 Paseo 侧边栏的图标。失败的卡片带红色底色。已结束那一轮的计时取自该轮记录下的结束时间，过后再打开旧 agent 的 tab 也不会把它拉长；Claude 因出错（会话额度用尽、密钥无效）而结束的一轮算作失败。
- **打开**会跳到 agent 所在的 tab；提问请求显示「打开处理」。桌面和网页上，指针停在卡片上时它和其他按钮一起出现，双击卡片也能打开；平板上按钮在计时下方常驻一排；手机上「打开」在操作栏最右。子任务卡片在可打开父任务时，还会在旁边显示「打开父任务」；卡片上方仍有父任务链接。父任务卡片上有子任务 pill，按状态显示数量；点开后一次最多显示 8 行，可滚动查看更多，点某个子任务的行会定位到它自己的卡片并闪一下。
- **停止**带电源图标，排在按钮最前。网页上要再按一次，iOS 和 Android 上弹系统对话框确认。父任务可以只停自己，也可以连同运行中的子任务一起停止。桌面上等待中的卡片把「停止」放进菜单和详情，底栏留给请求本身：tool、plan、mode 类权限请求可以直接在卡片上允许或拒绝；结构化问题请求会在卡片摘要中显示问题文本，并打开对应 tab 供用户回答。
- **标为已读**出现在待查看的卡片上（跑完或失败），占据「停止」的位置，用未读的绿色。它会清除 Paseo 里这个 agent 的提醒，把卡片移到已完成，直到下一次输入；之后若有一轮或子 agent 失败，卡片会回来。已完成卡片上的「保持未读」把它送回待查看。
- **归档**出现在待查看或已完成的普通任务卡片上，效果和 Paseo 自己的归档一样；在待查看卡片上，它排在「标为已读」和「打开」之间。已归档任务在原来「打开」的位置显示「取消归档」，因为 Paseo 无法为插件保留已归档 agent 的 tab；取消归档后「打开」就回来了。如果归档 workspace 时删除了 worktree，且 Paseo 能恢复该 workspace，取消归档会先让 Paseo 重建它，和 Paseo 自己的恢复一样。
- 桌面和网页上，右键卡片打开菜单：打开 tab、重命名、自动更新标题、打开父任务的 tab 或定位到父任务卡片；复制会话 ID、标题、workspace 或项目名；按它的 agent、项目或 workspace 过滤看板；以及卡片当前可用的停止、标为已读、保持未读、归档或取消归档。每一项都标着对应的按键（见[过滤、排序与快捷键](#过滤排序与快捷键)）。
- **自动更新标题**会生成新标题，不会多出一张卡片。先在「任务看板 → 自动标题」里配置服务商、模型和 Prompt，再从活动卡片的右键或长按菜单里选这一项。模型写标题时，新标题伴着一道扫光逐字出现在卡片上；出错时保留原标题，提示可以关掉或重试。生成期间手动改过的标题会保留。
- 服务商派出的子 agent（例如 Claude Code 的 Agent 工具）用虚线卡片显示，沿用父任务的项目和标签。「打开」进入父任务的对话。子 agent 失败后进入待查看，可以单独标为已读，也可以随父任务一起标为已读。本机的子 agent 还支持「保持未读」「归档」和「取消归档」。归档只改变插件里的卡片状态。
- 卡片在列之间滑动而不是跳动，改过滤条件时也一样；泳道折叠、展开或改变宽度时有过渡，各列的计数滚动到新数值。系统开启「减弱动态效果」时，这些动画都会关闭。

### 过滤、排序与快捷键

- 可按主机、agent、标签、项目和 workspace 筛选。选中项目会包含它的所有 workspace。搜索框可匹配任务信息和首条消息。开启「全文搜索」后，还会搜索可用会话中的消息和思考内容，结果随内容加载逐步显示。
- 双击泳道里卡片下方的空白处可折叠该列，空泳道也支持双击或连点两下折叠。
- 过滤栏末尾依次是已完成时间窗口（24h、7d、∞），子任务、已归档泳道和空分组三个开关，排序和泳道宽度；指针停在控件上会显示说明。隐藏子任务时，子任务并入父任务的卡片，但运行中、待输入和失败的子任务仍保留自己的卡片，除非父任务的卡片就在同一列。可按 workspace、项目、分支、文件夹、标题、创建时间、更新时间、上下文或耗时排序，排序只作用于已加载的卡片。
- 「自动折叠空泳道」默认关闭，可在任务看板设置、桌面工具栏或平板视图菜单中开启，仅对当前设备生效。
- 桌面和网页上的快捷键：J/K 或 ↑/↓ 在一列内移动，H/L 或 ←/→ 跨列移动，Enter 打开当前卡片的 tab，/ 搜索，] 开关侧栏，Esc 逐层退出。在当前聚焦或选中的卡片上，按它右键菜单里标出的字母，不用打开菜单就能执行那一项：A 归档（或取消归档），U 标为已读，N 保持未读，R 重命名，T 更新标题，S 停止，C/I/W/P 复制，卡片聚焦时按 O 打开父任务的 tab，B 定位到父任务卡片，F 打开过滤项。Shift+S 和 Shift+A 切换子任务和已归档泳道。`.` 或 Shift+F10 打开卡片菜单，空格显示或收起它的详情，E 折叠或展开空泳道，G 切换是否显示没有任务的分组，`,` 打开任务看板设置。

### 卡片详情

点一下卡片，就在详情里打开它。没有选中卡片时，侧栏显示过滤后各列的数量，总数旁边概括当前的过滤条件，下面按 agent、标签、项目和 workspace 给看板分组并显示数量，点某一组即按它过滤。

详情顶部是状态、标题、模型、思考等级、模式和标签，以及操作：「打开」（提问类请求显示「打开处理」；桌面上在最前，触控设备上在最后）、「停止」、「标为已读」或「保持未读」，以及「归档」或「取消归档」。接着是这张卡片最需要关注的内容：运行中的这一轮（每秒走动的本轮计时、Claude Code 和 Codex 会话的累计 token 及缓存占比、上下文）、待处理的权限请求、失败的错误信息，或者上一轮的耗时、费用和 token 摘要。然后是下面几节，等待中和失败的卡片把「属性」放在最前：

- **首条消息**和 agent 的**最后回复消息**，按 Markdown 绘制，都可以复制；较长的先折叠到四行。点「查看完整对话」可在看板内浏览上下文，用户消息中的图片也能预览。
- **子任务**：样式与 Paseo 0.12 的子 agent 行一致：agent 标识角上带状态（已完成子任务显示绿色对勾，已归档子任务显示归档标记），标题下面是模型、思考等级、模式和上下文，上方按状态显示数量。默认显示十条，点数量那一行展开其余的。
- **属性**：带图标的项目、workspace 及其类型；分支（领先、落后和未提交改动）；目录；PR；父任务。分支名和路径可在所在行复制；过长的路径折叠中间部分。已归档的父任务带标记，并提供「取消归档」。
- **用量**：上下文、token 构成图、累计费用和上一轮耗时。
- **活动**：创建、最后一条消息、本轮开始或等待，以及最后一次更新或失败。

在详情侧栏中点开消息里的文件链接，预览会从底部弹出，拖动可调整高度。远程任务的文件从任务所属主机读取。关闭预览即可回到卡片。摘要和文件预览中不提供「引用」和「添加到对话」。

桌面、网页、手机和平板均可在任务详情工具栏中点击「打开」旁的「查看完整对话」，用 Paseo 输入框回复。进入对话可能会将任务标为已读。点击标题栏右上角的「打开对话」可切到标签页，支持的宿主也会在输入框右上角显示这个按钮。运行中 Esc 可能会中断任务，返回摘要请点击「← 消息」。

### 按屏幕尺寸

| 看板 | 详情的位置 | 顶部 |
| --- | --- | --- |
| 手机（Paseo 的紧凑布局） | 盖在看板上的弹层，可切换到同一列的上一张、下一张，「打开」或「打开处理」和「停止」或「归档」，或权限按钮，固定在拇指够得到的底部 | 一次一列，顶部是带计数的列标签；搜索和已归档泳道开关；空分组开关和其他过滤条件在弹层里 |
| 1,020pt 起 | 泳道旁的侧栏；桌面和网页上可以拖动边缘实时调宽 | 完整的过滤栏 |
| 784–1,020pt | 浮在泳道上方的面板，点卡片或侧栏开关时出现，点泳道空白处或按 Esc 收起 | 完整的过滤栏 |
| 不足 760pt（折叠屏、打开了 Paseo 侧边栏的竖屏平板） | 点按卡片后，底部弹层默认展开到最大高度。向下拖、点遮罩、点关闭按钮或按 Esc 关闭；宽 640pt 起分两栏 | 收成一行：搜索和已归档泳道开关，以及一个放空分组开关、过滤、排序、子任务、已完成时间窗口和泳道宽度的弹层 |

每种形态在临界宽度外还会多保持 24pt，调整看板宽度时不会来回跳。平板或桌面上的看板放不下所有泳道时，泳道保持宽度、左右滚动。手机上卡片只画较少的字段（状态、标题、agent pill、计时和按钮始终显示；项目、workspace、分支、第一个标签和子任务按设置显示；上下文占用超过 80% 时才显示占用环；文件夹、路径、Git 状态、PR 和项目图标只在详情里显示），字号和点按区域都更大；「手机上使用精简卡片」还能再精简。

看板打开时 App 重连，看板会带着原来的卡片、所在列和过滤条件回来，而不是从头加载。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-filters-dark.png"><img width="420" alt="11 英寸 iPad 竖屏：窄看板的单行顶部打开了筛选，含子任务、agent、标签、已完成时间范围、泳道宽度和排序" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--images--ipad-tasks-filters-light.png"></picture>

---

## 设置

设置页的版本标签比较当前安装的 Git 修订与 Paseo 插件市场审核通过的版本，并通过公开映射显示版本号。你可以随时手动检查。开启「自动检查更新」（默认开启）后，即使没有打开客户端，daemon 每 24 小时也最多自动检查一次。检测到市场有更新版本时，看板所有者会在桌面端（含桌面浏览器）的 Tasks 看板看到新版提醒。若该版本附带图文说明，可从这条提醒或版本标签打开更新摘要与截图。

插件不会自动安装更新。版本标签按版本列出更新说明，并提供可复制的更新命令，在网页和桌面端连接 macOS 主机时还可把命令发到终端供你核对后执行。仅凭修订不同不能判断哪一侧更新。

同一标签里的「Agent 版本」会对照发布来源检查主机上已启用的 Agent CLI，并在可验证时给出更新命令。

**设置 → 插件 → Better Paseo**，页面 **设置**。页面分「聊天展示」「任务看板」和「版本」三个标签；前两个标签顶部有任务看板开关。在聊天展示标签里，一段用时间线组件绘制的示例对话会实时跟随每一项修改：宽窗口下显示在选项旁边，其他情况显示在选项上方；其中 Read 行的悬停预览常驻展开。在网页和桌面上，预览标题栏的「桌面端 / 移动端」切换可以按 iOS 样式、手机宽度绘制同一段对话，并使用你选的行内代码颜色。父选项关闭时，子选项变灰；某个平台用不上的选项在该平台上隐藏；「恢复全部默认设置」需要再点一次确认。

**通用 → 优化对话时间线** 默认开启。关闭后整个聊天交给 Paseo 和其他插件，并隐藏「工作过程」以及工具调用、间距、消息和悬停预览分组。Tasks 看板和翻译不受此设置影响。

<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-zh-dark.png"><img alt="设置页与实时预览" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-zh-light.png"></picture>
<picture><source media="(prefers-color-scheme: dark)" srcset="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-tools-zh-dark.png"><img alt="块字号设置与实时预览" src="https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/media--docs--images--settings-tools-zh-light.png"></picture>

| 分组 | 设置 | 默认 | 作用 |
| --- | --- | --- | --- |
| 通用 | 优化对话时间线 | 开 | 使用本插件绘制工具调用、思考、待办清单、提示、上下文压缩行、提问和回复。关闭后整个聊天交给 Paseo，其 Summary 工具调用显示模式可以折叠工具调用。 |
| 通用 | 语言 | 跟随 Paseo | 设置页、Tasks 看板和时间线上的插件界面支持英文、简体中文、繁体中文、日语和韩语。设为跟随 Paseo 时匹配宿主语言，宿主跟随系统时按设备语言匹配。翻译对话内容请使用下方的「翻译」设置。 |
| 通用 | 文件打开方式 | 系统应用 | 点按文件时在 daemon 主机上用什么打开：系统应用，或主机上已安装的编辑器（Cursor、VS Code、Zed、Xcode、JetBrains 系列等）。文件夹和任何会被执行的文件仍按系统方式定位。见[打开文件](#打开文件)。 |
| 通用 | 工作过程 | 标准 | 简洁、标准或详细，见[工作过程](#工作过程)。选「简洁」时，工具调用分组收在「仍要调整」后面。 |
| 外观 | 强调色 | 主题 | 跟随 Paseo 主题，或选玫瑰、Claude 陶土、琥珀、翠绿、锌灰、午夜蓝、Ghostty 浅蓝、紫罗兰、纯黑。只替换强调色。 |
| 外观 | 界面字体 | 跟随 Paseo | Paseo 的界面字体、Inter（仅网页，由 daemon 下发）或系统字体。 |
| 外观 | 移动端行内代码 | 深灰 | iOS 和 Android 上行内代码的文字颜色：深灰、珊瑚红、Claude 陶土、琥珀、翠绿、绿、午夜蓝、蓝、紫、纯黑。网页端保留灰色底块。 |
| 代码字体 | 等宽字体 | 跟随 Paseo | 可选跟随 Paseo 或自定义。跟随 Paseo 的顺序是：宿主向插件提供字体设置时用宿主的设置；否则在网页和桌面上读取 Paseo 外观设置里的等宽字体和字号；再否则用 Paseo 默认等宽字体。iOS 和 Android 上「自定义」只列出系统自带的字体。 |
| 代码字体 | 自定义等宽字体 | 空 | 仅「等宽字体」选「自定义」时生效。网页端可填字体族名称（最多 200 字符，不存在时沿等宽字体栈回退）；iOS 和 Android 只能选择平台提供的字体。 |
| 代码字体 | 代码字号 | 跟随 Paseo | 或 10–22px，行高为字号的 1.5 倍。作用于代码、diff、终端和路径。 |
| 工具调用 | 块字号 | 13px | 9–20px，用于工具行、思考、待办和提示。这些块里的文字一起变化。代码、diff 和终端输出仍用代码字号。 |
| 工具调用 | 行首标识 | 图标 | 工具行和思考行开头显示图标、名称（如 Bash、Read）或两者。 |
| 工具调用 | 文件路径 | 相对 | 相对工作区或绝对路径。复制时总是绝对路径。 |
| 工具调用 | 自动展开失败的调用 | 关 | 开启后，失败的调用会自动展开并显示错误；你手动展开或折叠过的调用保持原样。 |
| 间距 | 紧凑行距 | 开 | 插件行后面还有一行时，下方间距从 16pt 缩到 4pt；Paseo 已经把插件行紧挨着排好时，不再额外收紧。行间重叠时请关闭。 |
| 间距 | 紧凑回复间距 | 开 | 已完成的回复后紧跟插件行（包括待办行）时，把间距从 16pt 缩到 4pt。重叠时请关闭。 |
| 消息 | 回复使用插件 Markdown | 开 | 关闭后回复交给 Paseo，恢复宿主完整信息栏，并可用宿主图片和 Paseo 的文件链接；开启时也支持 Mermaid 图表。 |
| 消息 | 交给 genui 渲染交互式回复 | 开 | 含 `ui`、`app`、`openui-lang`、`openui-pane`、`a2ui` 或 `a2ui-pane` 代码块的回复交给其他渲染器；没有对应插件时，Paseo 显示普通 Markdown，不显示插件回复信息栏。 |
| 消息 | 回复信息栏 | 开 | 每轮最终回复下插件的信息栏：复制、模型、时间、耗时和翻译。Paseo 0.17.5 及以上版本会在下方显示自己的信息栏（复制、Fork、耗时）；关闭后只保留 Paseo 的。 |
| 消息 | 选择表格单元格中的文字 | 关 | 仅手机端：长按 Markdown 表格单元格可像段落一样选择部分文字，同时关闭长按/双击整格选中。 |
| 消息 | 交给其他插件的工具 | 空 | 用逗号分隔的工具名或 MCP 服务名，这些调用由 Paseo 或其他插件绘制。 |
| 消息 | 用 Google 补全网站图标 | 关 | 链接所在网站取不到自己的图标时，改向 Google 图标服务查询，会把这些域名发给 Google。解析到内网地址的域名不会发送，使用 fake-IP 代理时也不会发送。 |
| 消息 | 链接卡片显示网页标题 | 开 | 网页和桌面：链接卡片显示网页标题，标题由 daemon 读取；内网域名和地址不会读取。 |
| 消息 | Markdown 样式 | 文档 | 文档、紧凑或终端（正文使用代码字体）。 |
| 消息 | 选中文字工具栏 | 开 | 网页和桌面：选中文字后显示「复制」和「添加到对话」；滚动时工具栏收起。 |
| 悬停预览 | 悬停预览 | 开 | 桌面悬停折叠行或路径时预览内容；关闭区块详情时，在触控设备上长按折叠行可预览。 |
| 悬停预览 | 区块详情面板（预览） | 开 | 触控设备上点按行在抽屉或面板中打开它的[详情](#区块详情)，长按显示行的操作；桌面上从悬停预览和右键菜单打开面板。关闭后点按在原地展开，长按打开预览。 |
| 悬停预览 | 预览文字缩放 | 100% | [详情](#区块详情)支持 60%–190% 缩放，可用工具栏或双指捏合调整。 |
| 悬停预览 | 延迟 | 1 秒 | 桌面上预览弹出前的等待时间，0–10 秒，保存精度为 0.1 秒。仅网页和桌面。 |
| 悬停预览 | 自动换行 | 开 | 预览面板和最大化代码预览的原始文本会自动换行；关闭后可横向滚动。 |
| 悬停预览 | 显示行号 | 开 | 在文件、diff 和命令输出左侧显示行号；diff 显示的是文件中的行号。 |

同一标签里的「翻译」分组见[翻译](#翻译)；它和任务看板标签里的「自动更新标题」一样，有自己的恢复默认入口。

**设置存在哪里。** 偏好通过 SDK 的主机级设置保存在 daemon 上（`shared/preferences-settings.ts` 里的 `presentation` 记录），所以**连接同一个 daemon 的所有客户端共用一份设置**：在桌面上改，iOS 上也会生效，反之亦然。某个平台画不出来的值会按原样保存，只在绘制时降级（自定义字体在 iOS 和 Android 上变成系统等宽字体，Inter 变成系统字体）。网页端的 `localStorage` 只用作快速启动的缓存。插件加载时就向 daemon 读取设置，所以最先画出的行通常已经用上；如果设置来得晚，网页上先用缓存值、iOS 和 Android 上先用默认值绘制，到达后切换一次。

**设置立即生效。** 本地偏好状态更新后，已经显示的插件条目也会立即重绘。daemon 会保存设置并同步给其他连接的客户端，无需重新加载聊天。「自动展开失败的调用」会沿用已保存的逐项展开状态；没有记录时才采用设置作为初始状态。

### 任务看板设置

「任务看板」标签用示例 agent 画出每一列泳道，随每个选项实时重绘；页面够宽时，「桌面端 / 移动端」切换可以按手机的样子绘制看板。设置记录是 `shared/tasks-settings.ts` 里的 `tasks`，其中标注为仅保存在当前设备的选项不会同步到其他客户端。

自动标题使用另一份主机级记录 `title-generation`。默认用卡片所属 agent 自己的服务商、模型和思考等级生成标题；开启「自定义自动标题模型」可以改选主机上其他服务商的模型（选快的，例如 DeepSeek Flash 或 Haiku）；「关闭标题生成思考模式」默认开启，会关闭思考或用最低等级。编辑 Prompt 后保存。默认 Prompt 要求用用户的语言生成简短标题。「自动优化新任务标题」默认关闭。开启后，AI 开始处理第一条消息时生成一次，只使用这条消息的前 1000 个字符；回复和后续消息不会推迟或改变这份输入。明确设置或手动改过的标题会保留。插件停机期间错过的开始不会补做；没有规范首条消息 turn ID 的 CLI/SDK 请求会跳过。想按整段对话生成，请用菜单里的操作。生成时会在后台 workspace 里运行一个普通 agent，它挂在原项目下，但工作目录是插件的中性目录，不会向原任务发送 prompt。读取已关闭任务的历史可能会重新打开它的服务商会话。跟随卡片 agent 时，辅助 agent 沿用服务商已配置的权限，「不要使用工具」的指令不是沙箱；使用自定义模型时，它在该服务商的沙箱或最严格的权限模式下运行，所有权限请求都会被拒绝，无法限制权限的服务商会被拒绝使用。后台历史以及普通的 hook 和通知仍会产生；插件或 daemon 关闭时可能留下未完成的后台任务。正常完成时会先归档辅助 workspace，再改标题。宿主需要支持后台 workspace，不需要内部 agent API。

| 分组 | 设置 | 默认 | 作用 |
| --- | --- | --- | --- |
| 任务看板 | 启用任务看板 | 开 | 在侧边栏和 Command Center 加入「任务」。关闭时没有入口，不订阅 agent，也不下载看板的代码。 |
| 任务看板 | 快速打开任务面板 | Cmd/Ctrl+Shift+Y | 网页和桌面：Paseo 窗口有焦点时用这个快捷键打开看板。支持时在 Paseo 设置 → 快捷键中修改或清除。已自定义或清除的快捷键保留到主动切换。 |
| 任务看板 | 显示已归档泳道 | 开 | 在已完成之后多一列，列出已归档的任务和已归档 workspace 里的任务，时间窗口与已完成相同。看板工具栏上也有开关。关闭时不向 daemon 要已归档的 agent。只保存在当前设备。 |
| 卡片 | 卡片信息密度 | 标准 | 精简、标准、完整会一次写入下面所有字段开关；手动改动任一开关后变为「自定义」。 |
| 卡片 | 显示字段 | 标准预设 | agent 品牌标识、模型、思考等级、项目、项目图标、workspace 名称、分支、Git 状态、文件夹、完整路径、标签、关联 PR、计时 / 完成于、上下文占用环、计划胶囊和子任务摘要。标准不显示 Git 状态、完整路径和关联 PR；精简只保留模型、思考等级和计时。 |
| 卡片 | 标签数量 | 2 个 | 1、2、3 个或全部，其余收成 +N。 |
| 卡片 | 标题行数 | 2 行 | 卡片标题显示 1–4 行或全部。只保存在当前设备。 |
| 卡片 | 手机上使用精简卡片 | 关 | 开启后，手机上无论选哪种密度都按精简卡片显示。 |
| 侧边栏 | 侧边栏样式 | 新版概览 | 支持此功能的客户端默认按泳道显示计数，关闭看板后仍会加载历史任务。可切回「旧版计数」。仅保存在当前设备。 |
| 侧边栏 | 侧边栏入口计数 | 待输入 · 运行中 · 待查看 | 使用旧版计数时，可只显示待输入或隐藏计数。原生手机端默认隐藏。仅保存在当前设备。 |
| 看板 | 已完成默认时间窗口 | 近 7 天 | 近 24 小时、近 7 天或全部，作用于已完成和已归档。看板上的时间窗口控件只改当前这块看板。 |
| 看板 | 泳道宽度 | 默认 | 紧凑（260–280pt）、默认（300–340pt）或宽松（340–400pt），用于桌面、网页和平板，与看板上的泳道宽度菜单是同一个选项；看板放不下时泳道左右滚动。手机上每次只显示一条泳道，不显示这一项。只保存在当前设备。 |
| 看板 | 显示子任务 | 开 | 关闭时子任务并入父任务的卡片；运行中、待输入和失败的子任务仍保留自己的卡片，除非父任务的卡片就在同一列。只保存在当前设备。 |
| 看板 | 显示全部 | 开 | 过滤菜单和侧栏列出 Paseo 里所有的 agent、标签、项目和 workspace，看板上没有任务的显示 0，已完成和已归档计入。工具栏上也有开关。只保存在当前设备。 |
| 恢复 | 恢复任务看板默认设置 | — | 把卡片、看板和侧栏选项恢复为默认，看板开关和自动标题设置不变；需要确认。 |

「卡片」和「看板」分组各有自己的恢复默认入口（卡片的恢复也会重置标题行数和手机精简卡片），「自动更新标题」和「翻译」也一样。

---

## 查找文字

Paseo 自带的聊天查找（macOS 上是 Cmd+F，Windows 和 Linux 上是 Ctrl+F）定位不到插件绘制的行。所以 Better Paseo 在桌面和网页上接管同一个按键（光标在聊天输入框里时也一样），在聊天上方打开自己的查找栏。它搜索已经渲染的所有内容，包括工具卡片和结构化问答记录：Enter 下一个，Shift+Enter 上一个，Escape 关闭。它只能搜到已加载的消息，往上滚动即可包含更早的历史。

macOS 上的 Ctrl+F 从不接管：在输入框里它仍然把光标前移一个字符。

如果想对回复使用 Paseo 原生查找（它也能搜到未加载的历史），关闭「回复使用插件 Markdown」。这样回复和提问由 Paseo 自己绘制，Cmd+F（Windows 和 Linux 上是 Ctrl+F）打开的就是 Paseo 的查找。工具、思考和待办卡片仍由插件绘制。

## 打开文件

网页和桌面端悬停在回复里的本地文件链接上，会显示文件名、路径和可读取的文件大小。点击卡片里的按钮可以复制路径或打开所在文件夹。

![checkout-audit.md 的文件预览卡片，显示大小、复制和打开文件夹操作以及路径](https://github.com/RoundRedDot/better-paseo/releases/download/media-assets/promo-v18-file-preview.png)

在支持并排打开的桌面客户端，点聊天里的网页链接可在对话旁浏览网页，点工作区内的文件可在对话旁的 Paseo 文件面板中预览。文件路径支持 `index.ts:12` 和 `index.ts#L12-L20`，Markdown 链接还可跳到指定标题。

- **工作区文件面板**支持打开图片、PDF、受支持的视频，并预览 5 MiB 以内的 Markdown、20 MiB 以内的 HTML 和 2 MiB 以内的文本文件。工作区中受支持的视频在移动端客户端同样可通过文件面板打开。
- **[区块详情](#区块详情)**开启后，手机、平板上或工作区外的文本文件（含 Markdown）可在聊天详情面板中直接预览，上限为 2 MiB。Markdown 可切换渲染视图与源码，相对链接按当前文件所在目录解析。
- **HTML** 在两处面板中的预览上限均为 20 MiB，内嵌图片计入文件大小。

桌面端点击无法在应用内预览的文件，或在文件卡片、图片查看器及预览工具栏中主动选择打开文件、打开所在文件夹、在浏览器中打开本地 HTML 时，才由 daemon 按 agent 工作目录解析路径并在 daemon 主机上打开。「文件打开方式」可选主机上已安装的编辑器，选「系统应用」时，或遇到文件夹与可执行文件时，均交由主机系统处理。

- **macOS** 下用 `open` 以默认应用打开普通文件，在访达中打开文件夹。应用、脚本、安装包、带可执行权限的文件以及无默认应用认领的文件只在访达中定位（`open -R`），点击不会直接运行。
- **Windows** 下在资源管理器中选中文件或打开文件夹。
- **其他系统**下用 `xdg-open` 打开文件所在目录或文件夹本身。无界面服务器或容器等没有 `xdg-open` 的主机无法弹出窗口，点击会复制绝对路径并给出提示，与触控设备一致。

在触控设备上，点按无法在面板中预览的文件会复制路径并给出提示（见[路径、复制与选中](#路径复制与选中)），因为触控设备看不到 daemon 主机的屏幕。文件已不存在时复制按下的链接文字。

Better Paseo 不读取指向网络共享或 Windows 设备的路径。`\\host\share`、`//host/share`、`\??\`、`\\?\`、`\\.\` 都在 daemon 访问文件系统之前被拒绝，读图和打开文件都一样。相对路径的图片预览仍会在该共享上读取，因为预览把工作区目录分开传送。打开文件时，客户端会先把路径拼成绝对共享路径，daemon 会拒绝。被拒绝的路径只保留为普通文本或无法打开的链接。

---

## 更多文档

- **[安装指南](docs/install-zh.md)：** 插件市场安装、更新、Git 跟踪与版本要求。
- **[性能测试报告](docs/performance-zh.md)：** 11 个典型场景下 220 次串行回放的完整实测数据（主线程耗时、行渲染、CLS 与内存）。
- **[限制与兼容性](docs/limitations-zh.md)：** 宿主与 SDK 限制、绕过的上游问题及版本兼容说明。
- **[常见问题排查](docs/troubleshooting-zh.md)：** 间距重叠、查找、耗时与连接断开等常见问题处理。
- **[开发指南](docs/development-zh.md)：** 项目结构、本地调试、Hermes 兼容性校验与发布流程。

## 关注

欢迎关注获取最新版本动态与更新：

- **小红书：** [个人主页](https://www.xiaohongshu.com/user/profile/63ba8f1d000000002702971c)
- **X (Twitter)：** [@tlittlefan](https://x.com/tlittlefan)

## 许可证

MIT
