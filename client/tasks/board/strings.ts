import type { DoneWindow, LaneWidth } from "../../../shared/tasks-settings";
import type { LaneId } from "../model";
import { NAME_KEYS, type BoardSort, type SortDirection, type SortKey } from "./sort";
import type { TasksLanguage } from "../i18n";
import { createLocaleRecord, remotePlural, remoteText } from "../../i18n/overlay";

/** The board's own words; Chinese follows the prototype. */
const en = {
  /** The board's name: screen title, sidebar row, settings page. */
  name: "Tasks",
  /** The Command Center item. */
  openBoard: "Open Tasks",
  quick: {
    title: "Quick task", choose: "Choose…", provider: "Provider", model: "Model", effort: "Thinking level", mode: "Mode",
    default: "Model default", prompt: "Prompt", submit: "Start task", pending: "Starting…", cancel: "Cancel", close: "Close",
    reload: "Reload choices", success: "Task started",
    noWorkspace: "No ready workspaces. Open a workspace on this host first.",
    noModels: "No models available. Check the provider settings on this host.",
    stale: "Could not verify access or choices. Reload and select again.",
    connectionLost: "The connection changed. Copy your prompt before reloading or closing. Both will discard this draft.",
    sending: "The request was sent. Closing won’t cancel it.",
    uncertain: "Launch unconfirmed. The board won’t retry, but Paseo may finish after reconnecting. Check the board before starting another task.",
  },
  lanes: { needs_input: "Waiting", running: "Running", review: "Review", done: "Done", archived: "Archived" } as Record<LaneId, string>,
  /** The phone's tabs: a quarter of 390 each. */
  tabs: { needs_input: "Waiting", running: "Running", review: "Review", done: "Done", archived: "Archived" } as Record<LaneId, string>,
  laneEmpty: {
    needs_input: "No tasks waiting for you",
    running: "No tasks running",
    review: "Nothing to review",
    done: "No finished tasks in this window",
    archived: "No archived tasks in this window",
  } as Record<LaneId, string>,
  laneEmptyHint: {
    needs_input: "Tasks that need permission or an answer show up here",
    running: "Start a task in any workspace and it shows up here",
    review: "Finished or failed tasks wait here until you look",
    done: "Switch to 7 days or All to see older tasks",
    archived: "Archived tasks, and those of archived workspaces, show up here. Switch to 7 days or All to see older ones",
  } as Record<LaneId, string>,
  boardEmpty: "No tasks yet",
  boardEmptyHint: "Start a task in any workspace and it shows up here by status",
  windows: { "24h": "24h", "7d": "7 days", all: "All" } as Record<DoneWindow, string>,
  total: (count: number) => `${count} ${count === 1 ? "task" : "tasks"}`,
  /** `total` without its number, for a count that rolls on its own. */
  totalUnit: (count: number): string => (count === 1 ? "task" : "tasks"),
  /** A lane's pill for new tasks out of view; it scrolls to the first. */
  newTasks: (count: number) => `${count} new ${count === 1 ? "task" : "tasks"}`,
  /** The phone tab's and the collapsed lane's dot. */
  newTasksIn: (lane: string) => `New tasks in ${lane}`,
  search: "Search tasks",
  historyLoading: "Loading older tasks",
  historyFailed: "Could not load older tasks",
  cancelSearch: "Stop search",
  resumeSearch: "Resume search",
  searchStopped: "Search stopped; results are incomplete",
  searchStoppedShort: "Stopped",
  historyFailedShort: "Load failed",
  fullConversationSearch: "Full search",
  fullConversationShort: "Full",
  fullConversationHint: (on: boolean): string => on
    ? "Turn off full search\nSearch task details and first messages only."
    : "Turn on full search\nSearch messages and reasoning in available conversations. Results appear as content loads.",
  /** Shown when the switch is pressed, for the mode just entered. */
  fullConversationToast: (on: boolean): string => on ? "Full search is on" : "Full search is off",
  conversationSearchCoverage: {
    loaded: (count: number) => `${count} loaded`,
    retry: "Retry",
    title: "Full conversation search",
    close: "Tap outside to close",
    readingHint: "Messages and reasoning are searched page by page. Results appear as matches are found.",
    tip: (count: number) => `${count} conversations loaded`,
    started: "Searching full conversations",
    complete: (loaded: number) => `Search complete, ${loaded} conversations loaded.`,
  },
  searchCoverage: {
    loaded: (count: number) => `${count} loaded`,
    retry: "Retry",
    title: "First-message search",
    close: "Tap outside to close",
    readingHint: "Results update as messages load.",
    tip: (count: number) => `${count} first messages loaded`,
    started: "Searching first messages",
    complete: (loaded: number) => `Search complete, ${loaded} first messages loaded.`,
  },
  searchButton: "Search",
  editSearch: "Edit search",
  project: "Project",
  workspace: "Workspace",
  agent: "Agent",
  /** The host filter: which of Paseo's configured hosts the board shows. */
  host: "Host",
  allHosts: "All hosts",
  /** A host in the host filter that is not connected: its cards stay as last read. */
  hostOffline: "Offline",
  labels: "Labels",
  /** The applied filter's chip. */
  hideSubtasks: "Hide subtasks",
  /** The board's switch: on shows every subtask. */
  showSubtasks: "Show subtasks",
  showSubtasksHint: "When off, running, waiting and failed subtasks still show, unless their parent's card is in the same lane",
  searchContains: "Contains",
  doneWindowLabel: "Done",
  clear: "Clear",
  clearAll: "Clear filters",
  /** Several picks of one filter folded into one chip: "2 projects and 1 workspace selected". */
  selected: (parts: string[]) => `${parts.join(" and ")} selected`,
  selectedUnits: {
    project: (count: number) => `${count} ${count === 1 ? "project" : "projects"}`,
    workspace: (count: number) => `${count} ${count === 1 ? "workspace" : "workspaces"}`,
    label: (count: number) => `${count} ${count === 1 ? "label" : "labels"}`,
    agent: (count: number) => `${count} ${count === 1 ? "Agent" : "Agents"}`,
    host: (count: number) => `${count} ${count === 1 ? "host" : "hosts"}`,
  },
  keys: { move: "Move", lane: "Lane", open: "Open", space: "Space", preview: "Preview", search: "Search" },
  collapse: "Collapse lane",
  markFilteredRead: "Mark filtered tasks as read",
  collapseTip: "Double-click blank area to collapse",
  expand: "Expand lane",
  emptyLanes: { auto: "Auto-collapse empty lanes", countdown: (seconds: number) => `Collapsing in ${seconds}s`, saveFailed: "Could not save the auto-collapse setting", collapse: "Collapse empty lanes", expand: "Expand empty lanes" },
  loadMore: "Load more",
  loading: "Loading",
  shown: (count: number) => `Showing ${count}`,
  filters: "Filters",
  more: "More",
  refreshTasks: "Refresh tasks",
  scrollBottom: "Scroll to bottom",
  /** A lane with more pages to load: the shortcut reaches the loaded cards' end. */
  scrollLoadedEnd: "Scroll to the end of loaded tasks",
  view: "View",
  reset: "Reset",
  /** The phone sheet folds the workspaces without an active task under this. */
  show: (count: number) => `Show ${count} ${count === 1 ? "task" : "tasks"}`,
  timeRange: "Range",
  doneRange: "Time range",
  clearFilters: "Clear filters",
  hiddenByFilters: "Hidden by the current filters",
  /** Under a lane's cards while the filters leave some of its own out; the filters follow on a second line. */
  laneHidden: (count: number) => `${count} hidden by filters`,
  noOptions: "Nothing to filter yet",
  /** The search field atop the project and workspace menus. */
  menuSearch: { placeholder: "Search", clear: "Clear search", empty: "No matches" },
  /** The search field atop the phone sheet's workspaces. */
  sheetSearch: "Search projects and workspaces",
  details: "Details",
  stoppedManually: "Stopped manually",
  closeMenu: "Close menu",
  sort: "Sort",
  sortDefault: "Default order",
  /** The filter bar's lane width menu; the choice is the Tasks setting, so every client of the host follows it. */
  laneWidth: {
    title: "Lane width",
    /** Short heading beside the toolbar's inline width choices. */
    label: "Lane width",
    /** Read out for the filter-bar button, which shows only the width's name. */
    button: (name: string) => `Lanes · ${name}`,
    names: { narrow: "Narrow", default: "Default", wide: "Wide" } as Record<LaneWidth, string>,
    saveFailed: "Couldn't save the lane width",
  },
  archivedLane: {
    /** The round Archive button's hint, in the filter bar beside the done window. */
    hint: "Show the archived lane after Done",
    /** The round Archive button's name, in the filter bar and the phone and narrow board headers. */
    row: "Show the archived lane",
    saveFailed: "Couldn't save the archived lane setting",
    /** A toast when an archived task is asked to open: Paseo would show another tab. */
    cannotOpen: "Unarchive this task to open it in Paseo",
    /** Notice when an archived card is outside the active history window. */
    outsideWindow: "Outside the current time range",
    showAllHistory: "Show all time",
  },

  emptyGroups: {
    /** The round switch's name, in the filter bar and the phone and narrow board headers. */
    row: "Show all",
    show: "Show empty groups",
    hide: "Hide empty groups",
    sheetLabel: (on: boolean): string => (on ? "Show all" : "Show groups with tasks"),
    hint: (on: boolean): string => (on ? "Includes groups with no tasks on the board" : "Hides groups with no tasks on the board"),
    saveFailed: "Couldn't save the empty groups setting",
  },
  /** The desktop bars' hover tips, shown under a control a pointer rests on. */
  tips: {
    project: "Filter by project",
    workspace: "Filter by workspace",
    agent: "Filter by Agent",
    host: "Filter by host",
    labels: "Filter by label",
    hideSubtasks: "Hide subtasks",
    doneWindow: "How far back Done and Archived reach",
    hideArchived: "Hide the archived lane",
    sort: "Order the cards in each lane",
  },
  back: "Back",
  sortKeys: {
    workspace: "Workspace",
    project: "Project",
    branch: "Branch",
    folder: "Folder",
    title: "Title",
    created: "Created",
    updated: "Updated",
    context: "Context",
    duration: "Duration",
  } as Record<SortKey, string>,
  sortOrders: {
    name: { asc: "A\u2192Z", desc: "Z\u2192A" },
    time: { asc: "oldest first", desc: "newest first" },
    amount: { asc: "low\u2192high", desc: "high\u2192low" },
    length: { asc: "shortest first", desc: "longest first" },
  } as Record<"name" | "time" | "amount" | "length", Record<SortDirection, string>>,
  sortedAmong: (count: number) => `Sorted among the ${count} loaded`,
  accessFailed: "Could not check board access",
  accessFailedHint: "Check your connection and workspace permissions, then try again.",
  boardOff: "The Tasks board is off",
  boardOffHint: "Turn it on under Tasks board in Better Paseo's settings to see your tasks by status here",
  openSettings: "Open settings",
  settings: "Settings",
  answerFailed: (message: string) => `Could not answer: ${message}`,
  sidebar: {
    key: "Sidebar",
    resize: "Adjust sidebar width",
    show: "Show sidebar",
    hide: "Hide sidebar",
    close: "Close",
    sheetGrow: "Expand details",
    sheetShrink: "Collapse details",
    previous: "Previous task",
    next: "Next task",
    back: (title: string) => `Back to ${title}`,
    groups: { agent: "Agent", project: "Project", workspace: "Workspace", label: "Labels" } as Record<"agent" | "project" | "workspace" | "label", string>,
    noGroups: "Nothing to group yet",
    noLabel: "No labels",
    stopRun: "Stop",
    openTab: "Open",
    archived: "Archived · removed from the board",
    hidden: "Hidden by the current filters",
    deleted: "Task deleted",
    searchMatches: "Search matches",
    property: { project: "Project", parent: "Parent", branch: "Branch", cwd: "Directory", pr: "PR", labels: "Labels" },
  },
};

const zh: typeof en = {
  name: "任务",
  openBoard: "打开任务",
  quick: {
    title: "快速创建任务", choose: "请选择…", provider: "服务商", model: "模型", effort: "思考等级", mode: "模式",
    default: "模型默认", prompt: "提示词", submit: "开始任务", pending: "正在启动…", cancel: "取消", close: "关闭",
    reload: "重新加载选项", success: "任务已启动",
    noWorkspace: "没有可用的工作区。请先在此主机上打开工作区。",
    noModels: "没有可用的模型。请检查此主机的服务商设置。",
    stale: "无法确认权限或选项。请重新加载并选择。",
    connectionLost: "连接已变更。重新加载或关闭窗口都会丢弃草稿，请先复制提示词。",
    sending: "请求已发送，关闭窗口不会取消任务。",
    uncertain: "任务是否启动尚未确认。看板不会重试，但 Paseo 可能在重连后完成创建。请先查看看板，避免重复创建。",
  },
  lanes: { needs_input: "待输入", running: "运行中", review: "待查看", done: "已完成", archived: "已归档" },
  tabs: { needs_input: "待输入", running: "运行中", review: "待查看", done: "已完成", archived: "已归档" },
  laneEmpty: {
    needs_input: "没有等待你处理的任务",
    running: "当前没有运行中的任务",
    review: "没有未查看的结果",
    done: "这个时间范围内没有已完成的任务",
    archived: "这个时间范围内没有已归档的任务",
  },
  laneEmptyHint: {
    needs_input: "运行中的任务需要权限或回答时会出现在这里",
    running: "在任一工作区启动任务后会出现在这里",
    review: "跑完或失败的任务会先到这里等你查看",
    done: "可以切换到「7 天」或「全部」查看更早的任务",
    archived: "已归档的任务和已归档工作区里的任务会出现在这里。切换到「7 天」或「全部」可以看更早的",
  },
  boardEmpty: "还没有任务",
  boardEmptyHint: "在任一工作区启动任务后，它会按状态出现在这里",
  windows: { "24h": "24 小时", "7d": "7 天", all: "全部" },
  total: (count) => `${count} 个任务`,
  newTasks: (count) => `${count} 个新任务`,
  newTasksIn: (lane) => `${lane}有新任务`,
  totalUnit: () => "个任务",
  search: "搜索任务",
  historyLoading: "正在加载更早的任务",
  historyFailed: "加载历史任务失败",
  cancelSearch: "停止搜索",
  resumeSearch: "继续搜索",
  searchStopped: "搜索已停止，结果不完整",
  searchStoppedShort: "已停止",
  historyFailedShort: "加载失败",
  fullConversationSearch: "全文搜索",
  fullConversationShort: "全文",
  fullConversationHint: (on) => on
    ? "关闭全文搜索\n仅搜索任务信息和首条消息。"
    : "开启全文搜索\n搜索可用会话中的消息和思考内容，结果会随着内容加载逐步显示。",
  fullConversationToast: (on) => on ? "已开启全文搜索" : "已关闭全文搜索",
  conversationSearchCoverage: {
    loaded: (count) => `已加载 ${count} 个`,
    retry: "重试",
    title: "会话全文搜索",
    close: "点空白处关闭",
    readingHint: "逐页搜索消息和思考内容，找到匹配后实时加入结果。",
    tip: (count) => `已加载 ${count} 个任务的完整会话`,
    started: "正在搜索会话全文",
    complete: (loaded) => `搜索完成，已加载 ${loaded} 个任务的完整会话。`,
  },
  searchCoverage: {
    loaded: (count) => `已加载 ${count} 个`,
    retry: "重试",
    title: "首条消息搜索",
    close: "点空白处关闭",
    readingHint: "读完的任务会实时加入或移出结果。",
    tip: (count) => `已加载 ${count} 个任务的首条消息`,
    started: "正在搜索首条消息",
    complete: (loaded) => `搜索完成，已加载 ${loaded} 个任务的首条消息。`,
  },
  searchButton: "搜索",
  editSearch: "编辑搜索",
  project: "项目",
  workspace: "工作区",
  agent: "Agent",
  host: "主机",
  allHosts: "全部主机",
  hostOffline: "离线",
  labels: "标签",
  hideSubtasks: "隐藏子任务",
  showSubtasks: "显示子任务",
  showSubtasksHint: "关闭时，运行中、待输入和失败的子任务仍会显示，父任务在同一泳道时除外",
  searchContains: "包含",
  doneWindowLabel: "已完成",
  clear: "清除",
  clearAll: "清除筛选",
  selected: (parts) => `已选择 ${parts.join("和 ")}`,
  selectedUnits: {
    project: (count) => `${count} 个项目`,
    workspace: (count) => `${count} 个工作区`,
    label: (count) => `${count} 个标签`,
    agent: (count) => `${count} 个 Agent`,
    host: (count) => `${count} 台主机`,
  },
  keys: { move: "移动", lane: "换列", open: "打开", space: "空格", preview: "预览", search: "搜索" },
  collapse: "折叠此列",
  markFilteredRead: "将当前筛选结果标为已读",
  collapseTip: "双击空白区域可以折叠",
  expand: "展开此列",
  emptyLanes: { auto: "自动折叠空泳道", countdown: (seconds: number) => `${seconds} 秒后自动折叠`, saveFailed: "自动折叠空泳道的设置没有保存成功", collapse: "折叠空泳道", expand: "展开空泳道" },
  loadMore: "加载更多",
  loading: "加载中",
  shown: (count) => `已显示 ${count}`,
  filters: "筛选",
  more: "更多",
  refreshTasks: "刷新任务",
  scrollBottom: "滚动到底部",
  scrollLoadedEnd: "滚动到已加载任务的末尾",
  view: "视图",
  reset: "重置",
  show: (count) => `显示 ${count} 个任务`,
  timeRange: "范围",
  doneRange: "时间范围",
  clearFilters: "清除筛选",
  hiddenByFilters: "该任务被当前筛选隐藏",
  laneHidden: (count) => `${count} 个任务被筛选隐藏`,
  noOptions: "暂无可筛选的项",
  menuSearch: { placeholder: "搜索", clear: "清空搜索", empty: "没有匹配项" },
  sheetSearch: "搜索项目或工作区",
  details: "详情",
  stoppedManually: "已手动停止",
  closeMenu: "关闭菜单",
  sort: "排序",
  sortDefault: "默认顺序",
  laneWidth: {
    title: "泳道宽度",
    label: "列宽",
    button: (name: string) => `泳道 · ${name}`,
    names: { narrow: "紧凑", default: "默认", wide: "宽松" } as Record<LaneWidth, string>,
    saveFailed: "泳道宽度没有保存成功",
  },
  archivedLane: {
    hint: "在已完成之后显示已归档泳道",
    row: "显示已归档泳道",
    saveFailed: "已归档泳道的设置没有保存成功",
    cannotOpen: "已归档的任务需要先取消归档，才能在 Paseo 中打开",
    outsideWindow: "不在当前时间范围内",
    showAllHistory: "显示全部时间",
  },

  emptyGroups: {
    row: "显示全部",
    show: "显示空分组",
    hide: "隐藏空分组",
    sheetLabel: (on) => (on ? "显示全部" : "仅显示有任务的分组"),
    hint: (on) => (on ? "包含看板上没有任务的分组" : "隐藏看板上没有任务的分组"),
    saveFailed: "数量为 0 的分组设置没有保存成功",
  },
  tips: {
    project: "按项目筛选",
    workspace: "按工作区筛选",
    agent: "按 Agent 筛选",
    host: "按主机筛选",
    labels: "按标签筛选",
    hideSubtasks: "隐藏子任务",
    doneWindow: "已完成和已归档泳道显示多久以内的任务",
    hideArchived: "隐藏已归档泳道",
    sort: "每列卡片的排列顺序",
  },
  back: "返回",
  sortKeys: {
    workspace: "工作区",
    project: "项目",
    branch: "分支",
    folder: "文件夹",
    title: "标题",
    created: "创建时间",
    updated: "更新时间",
    context: "上下文占用",
    duration: "耗时",
  },
  sortOrders: {
    name: { asc: "A\u2192Z", desc: "Z\u2192A" },
    time: { asc: "最早在前", desc: "最新在前" },
    amount: { asc: "低\u2192高", desc: "高\u2192低" },
    length: { asc: "短\u2192长", desc: "长\u2192短" },
  },
  sortedAmong: (count) => `仅对已加载的 ${count} 条排序`,
  accessFailed: "无法确认看板访问权限",
  accessFailedHint: "请检查连接和工作区权限后重试。",
  boardOff: "任务看板未启用",
  boardOffHint: "在 Better Paseo 设置的「任务看板」中开启后，这里会按状态显示你的任务",
  openSettings: "打开设置",
  settings: "设置",
  answerFailed: (message) => `回答失败：${message}`,
  sidebar: {
    key: "侧边栏",
    resize: "调整侧边栏宽度",
    show: "显示侧边栏",
    hide: "隐藏侧边栏",
    close: "关闭",
    sheetGrow: "展开详情",
    sheetShrink: "收起详情",
    previous: "上一个任务",
    next: "下一个任务",
    back: (title) => `返回 ${title}`,
    groups: { agent: "Agent", project: "项目", workspace: "工作区", label: "标签" },
    noGroups: "暂无可分组的项",
    noLabel: "无标签",
    stopRun: "停止",
    openTab: "打开",
    archived: "已归档 · 已从看板移除",
    hidden: "当前筛选已隐藏这张卡",
    deleted: "任务已删除",
    searchMatches: "搜索命中",
    property: { project: "项目", parent: "父任务", branch: "分支", cwd: "工作目录", pr: "PR", labels: "标签" },
  },
};

export type BoardStrings = typeof en;

export const BOARD_STRINGS: Readonly<Record<TasksLanguage, BoardStrings>> = createLocaleRecord(
  "board",
  en,
  zh,
  (locale, merged) => ({
    total: (count) => remotePlural(locale, "board.total", count, en.total(count)),
    totalUnit: (count) => remotePlural(locale, "board.totalUnit", count, en.totalUnit(count)),
    newTasks: (count) => remotePlural(locale, "board.newTasks", count, en.newTasks(count)),
    newTasksIn: (lane) => remoteText(locale, "board.newTasksIn", en.newTasksIn(lane), { lane }),
    fullConversationHint: (on) => remoteText(locale, on ? "board.fullConversationHintOn" : "board.fullConversationHintOff", en.fullConversationHint(on)),
    fullConversationToast: (on) => remoteText(locale, on ? "board.fullConversationToastOn" : "board.fullConversationToastOff", en.fullConversationToast(on)),
    conversationSearchCoverage: {
      ...merged.conversationSearchCoverage,
      loaded: (count) => remoteText(locale, "board.conversationSearchCoverage.loaded", en.conversationSearchCoverage.loaded(count), { count }),
      tip: (count) => remotePlural(locale, "board.conversationSearchCoverage.tip", count, en.conversationSearchCoverage.tip(count)),
      complete: (loaded) => remotePlural(locale, "board.conversationSearchCoverage.complete", loaded, en.conversationSearchCoverage.complete(loaded), { loaded }),
    },
    searchCoverage: {
      ...merged.searchCoverage,
      loaded: (count) => remoteText(locale, "board.searchCoverage.loaded", en.searchCoverage.loaded(count), { count }),
      tip: (count) => remotePlural(locale, "board.searchCoverage.tip", count, en.searchCoverage.tip(count)),
      complete: (loaded) => remotePlural(locale, "board.searchCoverage.complete", loaded, en.searchCoverage.complete(loaded), { loaded }),
    },
    selected: (parts) => {
      const sep = remoteText(locale, "board.selectedJoiner", " and ");
      return remoteText(locale, "board.selected", en.selected(parts), { parts: parts.join(sep) });
    },
    selectedUnits: {
      project: (count) => remotePlural(locale, "board.selectedUnits.project", count, en.selectedUnits.project(count)),
      workspace: (count) => remotePlural(locale, "board.selectedUnits.workspace", count, en.selectedUnits.workspace(count)),
      label: (count) => remotePlural(locale, "board.selectedUnits.label", count, en.selectedUnits.label(count)),
      agent: (count) => remotePlural(locale, "board.selectedUnits.agent", count, en.selectedUnits.agent(count)),
      host: (count) => remotePlural(locale, "board.selectedUnits.host", count, en.selectedUnits.host(count)),
    },
    emptyLanes: {
      ...merged.emptyLanes,
      countdown: (seconds) => remoteText(locale, "board.emptyLanes.countdown", en.emptyLanes.countdown(seconds), { seconds }),
    },
    shown: (count) => remoteText(locale, "board.shown", en.shown(count), { count }),
    show: (count) => remotePlural(locale, "board.show", count, en.show(count)),
    laneHidden: (count) => remoteText(locale, "board.laneHidden", en.laneHidden(count), { count }),
    laneWidth: {
      ...merged.laneWidth,
      button: (name) => remoteText(locale, "board.laneWidth.button", en.laneWidth.button(name), { name }),
    },
    emptyGroups: {
      ...merged.emptyGroups,
      sheetLabel: (on) => remoteText(locale, on ? "board.emptyGroups.sheetLabelOn" : "board.emptyGroups.sheetLabelOff", en.emptyGroups.sheetLabel(on)),
      hint: (on) => remoteText(locale, on ? "board.emptyGroups.hintOn" : "board.emptyGroups.hintOff", en.emptyGroups.hint(on)),
    },
    sortedAmong: (count) => remoteText(locale, "board.sortedAmong", en.sortedAmong(count), { count }),
    answerFailed: (message) => remoteText(locale, "board.answerFailed", en.answerFailed(message), { message }),
    sidebar: {
      ...merged.sidebar,
      back: (title) => remoteText(locale, "board.sidebar.back", en.sidebar.back(title), { title }),
    },
  }),
);

/** The icon of a phone lane's empty state (prototype 04). */
export const LANE_EMPTY_ICON: Readonly<Record<LaneId, string>> = {
  needs_input: "CircleCheck",
  running: "CircleDashed",
  review: "Inbox",
  done: "Archive",
  archived: "Archive",
};

/** Which wording a key's two directions take. */
export function sortOrderKind(key: SortKey): "name" | "time" | "amount" | "length" {
  if (NAME_KEYS.has(key)) return "name";
  if (key === "created" || key === "updated") return "time";
  return key === "context" ? "amount" : "length";
}

/** A direction on its own, as a submenu row reads it: "A\u2192Z", "Newest first", "\u9ad8\u2192\u4f4e". */
export function sortOrderLabel(sort: BoardSort, strings: BoardStrings): string {
  const order = strings.sortOrders[sortOrderKind(sort.key)][sort.direction];
  return order.charAt(0).toUpperCase() + order.slice(1);
}

/** A sort as the pill reads it: "Branch A\u2192Z", "Updated newest first"; the default order when none. */
export function sortLabel(sort: BoardSort | null, strings: BoardStrings): string {
  if (!sort) return strings.sortDefault;
  return `${strings.sortKeys[sort.key]} ${strings.sortOrders[sortOrderKind(sort.key)][sort.direction]}`;
}
