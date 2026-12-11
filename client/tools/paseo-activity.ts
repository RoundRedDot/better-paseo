/**
 * Rows for Paseo's own tools that have no card of their own: workspaces,
 * schedules and heartbeats, hosts, change-request watches and the browser.
 * Each reads the daemon's answer into the row's words and a short body: the
 * facts as a list, a directory as a path, prompts as prose and code as code,
 * so no answer is drawn as a wall of JSON. An answer it cannot read stays as
 * text.
 *
 * Labels follow the host's own catalog (`PASEO_TOOL_CATALOG`).
 *
 * Pure: no React, no host hooks.
 */
import type { ActivityData, ActivityInput, ActivityRaw, ActivitySection } from "./activity";

type Rec = Record<string, unknown>;

function record(value: unknown): Rec | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Rec : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function records(value: unknown): Rec[] | undefined {
  return Array.isArray(value) ? value.flatMap((entry): Rec[] => { const row = record(entry); return row ? [row] : []; }) : undefined;
}

function plural(count: number, word: string, words = `${word}s`): string {
  return `${count} ${count === 1 ? word : words}`;
}

function firstLine(value: string | undefined): string | undefined {
  return value?.split("\n").map((line) => line.trim()).find(Boolean);
}

function baseName(path: string | undefined): string | undefined {
  return path?.split(/[\\/]/).filter(Boolean).pop();
}

function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

function section(label: string | undefined, value: string | undefined, format: ActivitySection["format"],
  language?: string): ActivitySection[] {
  return value?.trim() ? [{ ...(label ? { label } : {}), text: value, format, ...(language ? { language } : {}) }] : [];
}

/** Text set into markdown as it is: its own `*`, `_` or brackets do not turn into emphasis or links. */
function md(value: string): string {
  return value.replace(/[\\`*_[\]<>]/g, "\\$&").replace(/\n+/g, " ");
}

function code(value: string): string {
  return `\`${value.replace(/`/g, "'")}\``;
}

/** `2026-12-11 21:44` in local time, or the value as given when it is not a date. */
export function localTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `45s`, `20m`, `1h 30m`. */
function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)}h ${rest}m` : `${minutes / 60}h`;
}

type Fact = [label: string, value: string | undefined];

/** `- **Label** value` for each fact that has a value. */
function facts(rows: Fact[], label?: string): ActivitySection[] {
  return section(label, rows.filter(([, value]) => value).map(([name, value]) => `- **${name}** ${value}`).join("\n"), "markdown");
}

/* ----------------------------------------------------------------- answer */

/** Paseo's tool as Claude (`mcp__paseo__x`), Codex and Antigravity (`paseo.x`), OpenCode (`paseo_x`) or OMP (bare) name it. */
export function paseoToolName(name: string): string | undefined {
  return /^(?:mcp__paseo__|paseo[._])?([a-z_]+)$/.exec(name)?.[1];
}

/** The text of an MCP-style answer: a string, or its first text block. */
function contentText(output: unknown): string | undefined {
  if (typeof output === "string") return output;
  const content = record(output)?.content;
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    const value = text(record(block)?.text);
    if (value) return value;
  }
  return undefined;
}

interface PaseoAnswer {
  /** The structured answer: `structuredContent`, OMP's `details`, Claude's `{ output }`, or JSON in the text. */
  result?: Rec;
  /** The answer's text, which for some tools is all there is. */
  body?: string;
  /** The tool failed though the call completed: MCP's `isError`, or the browser's `ok: false`. */
  failure?: string;
}

/** A record with something in it: OMP sends `details: {}` with a failure's text. */
function filled(value: unknown): Rec | undefined {
  const row = record(value);
  return row && Object.keys(row).length ? row : undefined;
}

/**
 * A failure's own words: the daemon's `{ "error": … }`, the messages of an
 * input check's issue list (`[{ "message": … }]`), or the text as it is.
 */
function failureText(body: string | undefined, result: Rec | undefined): string | undefined {
  if (text(result?.error)) return text(result!.error);
  if (!body) return undefined;
  try {
    const issues = JSON.parse(body) as unknown;
    if (Array.isArray(issues)) {
      const messages = issues.flatMap((issue) => text(record(issue)?.message) ?? []);
      if (messages.length) return messages.join("\n");
    }
  } catch { /* not an issue list */ }
  return body;
}

function paseoAnswer(output: unknown, status: string): PaseoAnswer {
  const envelope = record(output);
  const blocks = Array.isArray(envelope?.content);
  const structured = filled(envelope?.structuredContent) ?? (blocks ? filled(envelope?.details) : undefined) ??
    (envelope && Object.keys(envelope).length === 1 ? record(envelope.output) : undefined);
  const body = typeof output === "string" ? output : text(envelope?.output) ?? contentText(output);
  let result = structured;
  if (!result && body) {
    for (const start of [0, body.search(/^[{]/m)]) {
      if (start < 0) continue;
      try {
        result = record(JSON.parse(body.slice(start)));
        if (result) break;
      } catch { /* not JSON from here */ }
    }
  }
  const failure = result?.ok === false ? text(record(result.error)?.message) ?? failureText(body, undefined) ?? "The browser tool failed." :
    envelope?.isError === true || status === "failed" || (text(result?.error) && text(result?.code)) ? failureText(body, result) : undefined;
  return { result, body, failure };
}

function count(body: string | undefined, key: string): number | undefined {
  const value = body?.match(new RegExp(`^${key}=(\\d+)$`, "m"))?.[1];
  return value ? Number(value) : undefined;
}

/* ------------------------------------------------------------- workspaces */

/** A workspace record's facts, as `inspect_workspace` and `create_workspace` answer it. */
function workspaceSections(workspace: Rec, id: string): ActivitySection[] {
  const branch = text(workspace.branch);
  const base = text(workspace.baseBranch);
  const labels = Array.isArray(workspace.labels) ? workspace.labels.flatMap((label) => {
    if (typeof label === "string") return label ? [label] : [];
    const entry = record(label);
    const key = text(entry?.key) ?? text(entry?.name);
    return key ? [text(entry?.value) ? `${key}=${text(entry?.value)}` : key] : [];
  }) : record(workspace.labels) ? Object.entries(workspace.labels as Rec)
    .map(([key, value]) => typeof value === "string" && value ? `${key}=${value}` : key) : [];
  const isolation = text(workspace.isolation);
  const kind = text(workspace.kind)?.replace(/_/g, " ");
  const created = text(workspace.createdAt);
  const lastMessage = text(workspace.lastUserMessageAt);
  const parent = text(workspace.parentWorkspaceId);
  const metadata = record(workspace.metadata);
  return [
    ...facts([
      ["Project", text(workspace.project) && md(text(workspace.project)!)],
      ["Branch", branch ? `${code(branch)}${base ? ` from ${code(base)}` : ""}` : undefined],
      ["Status", text(workspace.status)?.replace(/_/g, " ")],
      ["Isolation", [isolation, kind !== isolation ? kind : undefined].filter(Boolean).join(" · ") || undefined],
      ["Background", workspace.background === true ? "yes" : undefined],
      ["Labels", labels.length ? labels.map(code).join(" ") : undefined],
      ["Parent", parent ? code(parent) : undefined],
      ["Created", created ? localTime(created) : undefined],
      ["Last message", lastMessage ? localTime(lastMessage) : undefined],
      ["ID", code(id)],
    ]),
    ...section("Directory", text(workspace.cwd), "path"),
    ...(metadata && Object.keys(metadata).length ? section("Metadata", JSON.stringify(metadata, null, 2), "code", "json") : []),
  ];
}

function readInspectWorkspace(input: Rec, result: Rec | undefined, raw: string | undefined): ActivityData {
  const workspace = record(result?.workspace) ?? result;
  const id = text(workspace?.workspaceId) ?? text(workspace?.id);
  if (!workspace || !id) {
    return { verb: "Inspect workspace", target: text(input.workspaceId), meta: [], icon: "FolderSearch",
      sections: section(undefined, raw, "code") };
  }
  return {
    verb: "Inspect workspace", target: text(workspace.title) ?? text(workspace.name) ?? id,
    meta: [text(workspace.project), text(workspace.branch)].filter((value): value is string => Boolean(value)),
    icon: "FolderSearch", sections: workspaceSections(workspace, id),
  };
}

function readCreateWorkspace(input: Rec, result: Rec | undefined, raw: string | undefined, running: boolean): ActivityData {
  const id = text(result?.workspaceId);
  const verb = running ? "Creating workspace" : "Created workspace";
  const target = text(result?.title) ?? text(input.title) ?? text(input.branchName) ?? baseName(text(result?.cwd) ?? text(input.path));
  const isolation = text(result?.isolation) ?? text(input.isolation);
  if (!result || !id) {
    return { verb, target, meta: isolation ? [isolation] : [], icon: "FolderPlus",
      sections: running ? section("Directory", text(input.path), "path") : section(undefined, raw, "code") };
  }
  return { verb, target, meta: isolation ? [isolation] : [], icon: "FolderPlus", sections: workspaceSections(result, id) };
}

/** Enough to find one by eye; an old daemon answered with every workspace it had. */
const LISTED_WORKSPACES = 50;

function readListWorkspaces(input: Rec, result: Rec | undefined, raw: string | undefined): ActivityData {
  const workspaces = records(result?.workspaces);
  const total = num(result?.totalCount);
  const target = text(input.query) ?? text(input.cwd) ?? text(input.projectId);
  if (!workspaces) return { verb: "Workspaces", target, meta: [], icon: "FolderTree", sections: section(undefined, raw, "code") };
  const shown = result?.hasMore === true && total !== undefined && total > workspaces.length
    ? `${workspaces.length} of ${total} workspaces` : plural(workspaces.length, "workspace");
  return {
    verb: "Workspaces", target, meta: [shown], icon: "FolderTree",
    sections: workspaces.length ? section(undefined, [...workspaces.slice(0, LISTED_WORKSPACES).map((entry) => {
      const name = text(entry.title) ?? text(entry.name) ?? text(entry.workspaceId) ?? "";
      // Older daemons name no project; the directory says which checkout it is.
      const where = text(entry.project) ?? baseName(text(entry.cwd));
      const parts = [where && md(where), text(entry.branch) && code(text(entry.branch)!),
        entry.background === true ? "background" : undefined].filter(Boolean);
      return `- **${md(name)}**${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
    }), ...(workspaces.length > LISTED_WORKSPACES ? [`- … ${workspaces.length - LISTED_WORKSPACES} more`] : [])].join("\n"), "markdown")
      : section(undefined, "No matching workspaces.", "markdown"),
  };
}

function readArchiveWorkspace(input: Rec, result: Rec | undefined, raw: string | undefined, running: boolean): ActivityData {
  const agents = Array.isArray(result?.archivedAgentIds) ? result.archivedAgentIds.length : 0;
  const left = record(result?.directoryLeftBehind);
  const id = text(result?.workspaceId) ?? text(input.workspaceId);
  const known = result && text(result.workspaceId);
  return {
    verb: running ? "Archiving workspace" : "Archived workspace", target: id,
    meta: [...(agents ? [plural(agents, "agent")] : []), ...(result?.removedDirectory === true ? ["directory removed"] : []),
      ...(left ? ["directory kept"] : [])],
    icon: "Archive",
    sections: known ? [
      ...facts([
        ["Agents archived", String(agents)],
        ["Directory", result.removedDirectory === true ? "removed" : left ? `kept: ${md(text(left.reason) ?? "not removed")}` : undefined],
        ["ID", id ? code(id) : undefined],
      ]),
      ...section("Directory kept", text(left?.path), "path"),
    ] : running ? [] : section(undefined, raw, "code"),
  };
}

/* ------------------------------------------------- schedules, heartbeats */

function cadenceText(cadence: Rec | undefined): string | undefined {
  if (!cadence) return undefined;
  if (cadence.type === "cron" && text(cadence.expression)) {
    return `${code(text(cadence.expression)!)}${text(cadence.timezone) ? ` ${text(cadence.timezone)}` : ""}`;
  }
  const every = num(cadence.everyMs);
  return cadence.type === "every" && every ? `every ${duration(every)}` : undefined;
}

function isSchedule(value: Rec | undefined): value is Rec {
  return Boolean(value && text(value.id) && record(value.cadence));
}

/** A schedule's runs, newest first; at most `limit`. */
function runLines(runs: Rec[], limit: number): string {
  return [...runs].sort((a, b) => (text(b.startedAt) ?? "").localeCompare(text(a.startedAt) ?? ""))
    .slice(0, limit).map((run) => {
      const started = text(run.startedAt);
      const ended = text(run.endedAt);
      const took = started && ended ? new Date(ended).getTime() - new Date(started).getTime() : NaN;
      const error = firstLine(text(run.error));
      return `- ${started ? localTime(started) : "Not started"} · ${text(run.status) ?? "unknown"}` +
        `${Number.isFinite(took) && took >= 0 ? ` · ${duration(took)}` : ""}${error ? ` · ${md(error)}` : ""}`;
    }).join("\n");
}

const RECENT_RUNS = 5;

/** A schedule's (or heartbeat's) facts, prompt and latest runs. */
function scheduleSections(schedule: Rec): ActivitySection[] {
  const target = record(schedule.target);
  const config = record(target?.config);
  const agent = target?.type === "agent" ? text(target.agentId) : undefined;
  const runs = records(schedule.runs);
  const when = (key: string) => text(schedule[key]) ? localTime(text(schedule[key])!) : undefined;
  return [
    ...facts([
      ["Status", text(schedule.status)],
      ["Cadence", cadenceText(record(schedule.cadence))],
      ["Next run", when("nextRunAt")],
      ["Last run", when("lastRunAt")],
      ["Paused", when("pausedAt")],
      ["Expires", when("expiresAt")],
      ["Max runs", num(schedule.maxRuns) !== undefined ? String(schedule.maxRuns) : undefined],
      ["Runs as", config ? [text(config.provider), text(config.model), text(config.modeId)].filter(Boolean).map((part) => code(part!)).join(" · ") || undefined
        : agent ? `agent ${code(shortId(agent))}` : undefined],
      ["ID", code(text(schedule.id)!)],
    ]),
    ...section("Directory", text(config?.cwd), "path"),
    ...section("Prompt", text(schedule.prompt), "markdown"),
    ...(runs?.length ? section(runs.length > RECENT_RUNS ? `Recent runs (${RECENT_RUNS} of ${runs.length})` : "Runs",
      runLines(runs, RECENT_RUNS), "markdown") : []),
  ];
}

const SCHEDULE_VERBS: Record<string, [string, string]> = {
  create_schedule: ["Creating schedule", "Created schedule"], update_schedule: ["Updating schedule", "Updated schedule"],
  delete_schedule: ["Deleting schedule", "Deleted schedule"], pause_schedule: ["Pausing schedule", "Paused schedule"],
  resume_schedule: ["Resuming schedule", "Resumed schedule"], run_schedule_once: ["Running schedule", "Ran schedule"],
  create_heartbeat: ["Creating heartbeat", "Created heartbeat"], delete_heartbeat: ["Deleting heartbeat", "Deleted heartbeat"],
};

function readScheduleChange(tool: string, input: Rec, result: Rec | undefined, raw: string | undefined, running: boolean): ActivityData {
  const heartbeat = tool.endsWith("_heartbeat");
  const schedule = isSchedule(result) ? result : undefined;
  const target = text(input.name) ?? text(schedule?.name) ?? text(input.id) ?? text(schedule?.id) ?? text(input.cron);
  // While it runs, or when its answer says nothing, the request is what there is to show.
  const requested = [
    ...facts([
      ["Cadence", text(input.cron) ? `${code(text(input.cron)!)}${text(input.timezone) ? ` ${text(input.timezone)}` : ""}` : undefined],
      ["Max runs", num(input.maxRuns) !== undefined ? String(input.maxRuns) : undefined],
      ["Expires in", text(input.expiresIn)],
    ]),
    ...section("Prompt", text(input.prompt), "markdown"),
  ];
  const done = result?.success === true;
  return {
    verb: SCHEDULE_VERBS[tool]![running ? 0 : 1], target,
    meta: schedule && text(schedule.status) && schedule.status !== "active" ? [text(schedule.status)!] : [],
    icon: heartbeat ? "HeartPulse" : "CalendarClock",
    sections: schedule ? scheduleSections(schedule) : running || done ? requested : [...requested, ...section(undefined, raw, "code")],
  };
}

function readListSchedules(result: Rec | undefined, raw: string | undefined): ActivityData {
  const schedules = records(result?.schedules);
  return {
    verb: "Schedules", meta: schedules ? [plural(schedules.length, "schedule")] : [], icon: "CalendarClock",
    sections: !schedules ? section(undefined, raw, "code") : !schedules.length ? section(undefined, "No schedules.", "markdown") :
      section(undefined, schedules.map((entry) => {
        const label = text(entry.name) ?? text(entry.id) ?? "";
        const next = text(entry.nextRunAt);
        const parts = [text(entry.status), cadenceText(record(entry.cadence)), next ? `next ${localTime(next)}` : undefined,
          text(entry.id) ? code(text(entry.id)!) : undefined].filter(Boolean);
        return `- ${md(label)}${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
      }).join("\n"), "markdown"),
  };
}

function readInspectSchedule(input: Rec, result: Rec | undefined, body: string | undefined, raw: string | undefined): ActivityData {
  const schedule = record(result?.schedule) ?? result;
  const runs = Array.isArray(schedule?.runs) ? schedule.runs.length : count(body, "runs_count");
  const status = text(schedule?.status);
  return {
    verb: "Inspect schedule", target: text(schedule?.name) ?? text(input.id),
    meta: [...(status && status !== "active" ? [status] : []), ...(runs !== undefined ? [plural(runs, "run")] : [])],
    icon: "CalendarClock", sections: isSchedule(schedule) ? scheduleSections(schedule) : section(undefined, raw, "code"),
  };
}

function readScheduleLogs(input: Rec, result: Rec | undefined, raw: string | undefined): ActivityData {
  const runs = records(result?.runs);
  return {
    verb: "Schedule logs", target: text(input.id), meta: runs ? [plural(runs.length, "run")] : [], icon: "ScrollText",
    sections: !runs ? section(undefined, raw, "code") : !runs.length ? section(undefined, "No runs yet.", "markdown") : [
      ...section(undefined, runLines(runs, 20), "markdown"),
      // A run's own output, the newest one that has any.
      ...section("Latest output", text([...runs].sort((a, b) => (text(b.startedAt) ?? "").localeCompare(text(a.startedAt) ?? ""))
        .find((run) => text(run.output))?.output), "markdown"),
    ],
  };
}

/* ------------------------------------------------------------------ hosts */

function readListHosts(result: Rec | undefined, raw: string | undefined): ActivityData {
  const self = record(result?.self);
  const hosts = records(result?.hosts);
  if (!self && !hosts) return { verb: "Hosts", meta: [], icon: "Server", sections: section(undefined, raw, "code") };
  const lines = [
    ...(self ? [`- **${md(text(self.label) ?? text(self.serverId) ?? "This host")}** · this host${text(self.serverId) ? ` · ${code(text(self.serverId)!)}` : ""}`] : []),
    ...(hosts ?? []).map((host) => {
      const name = text(host.label) ?? text(host.targetDescription) ?? text(host.serverId) ?? text(host.registrationId) ?? "Host";
      const error = text(record(host.error)?.message);
      const parts = [text(host.status), text(host.version) && `v${text(host.version)!.replace(/^v/, "")}`,
        text(host.serverId) && code(text(host.serverId)!), error && md(error)].filter(Boolean);
      return `- **${md(name)}**${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
    }),
  ];
  const online = (hosts ?? []).filter((host) => host.status === "online").length;
  return {
    verb: "Hosts", target: text(self?.label),
    meta: hosts ? [hosts.length ? `${plural(hosts.length, "remote host")}${online !== hosts.length ? `, ${online} online` : ""}` : "no remote hosts"] : [],
    icon: "Server", sections: section(undefined, lines.join("\n"), "markdown"),
  };
}

/* -------------------------------------------------------- change requests */

/** `owner/repo#12` for a GitHub pull request, `group/project!12` for a GitLab merge request, else the URL. */
function changeRequestRef(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const github = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  if (github) return `${github[1]}#${github[2]}`;
  const gitlab = /^https?:\/\/[^/]+\/(.+?)\/-\/merge_requests\/(\d+)/.exec(url);
  return gitlab ? `${gitlab[1]}!${gitlab[2]}` : url;
}

function readWatchChangeRequest(input: Rec, result: Rec | undefined, raw: string | undefined, running: boolean): ActivityData {
  const url = text(result?.url) ?? text(input.url);
  const verb = running ? "Watch change request" : "Watching change request";
  const state = text(result?.state);
  if (!result || !state) {
    return { verb, target: changeRequestRef(url), meta: [], icon: "GitPullRequest", sections: running ? [] : section(undefined, raw, "code") };
  }
  const checks = records(result.checks) ?? [];
  const tally = ["failed", "pending", "passed", "neutral"].flatMap((kind) => {
    const n = checks.filter((check) => check.state === kind).length;
    return n ? [`${n} ${kind}`] : [];
  }).join(", ");
  const head = text(result.headSha);
  const review = text(result.reviewDecision)?.toLowerCase().replace(/_/g, " ");
  return {
    verb, target: changeRequestRef(url),
    meta: [state, ...(text(result.checksState) ? [`checks ${text(result.checksState)}`] : []), ...(result.stale === true ? ["stale"] : [])],
    icon: "GitPullRequest",
    sections: [
      ...facts([
        ["State", state],
        ["Checks", text(result.checksState) ? `${text(result.checksState)}${tally ? ` (${tally})` : ""}` : undefined],
        ["Review", review],
        ["Head", head ? code(head.slice(0, 7)) : undefined],
        ["Watching", result.subscribed === true ? "yes, updates follow after this turn" : result.subscribed === false ? "no" : undefined],
        ["Link", url ? `<${url}>` : undefined],
      ]),
      ...(checks.length ? section("Checks", checks.map((check) => {
        const name = md(text(check.name) ?? text(check.id) ?? "check");
        return `- ${text(check.url) ? `[${name}](${text(check.url)})` : name} · ${text(check.state) ?? "unknown"}`;
      }).join("\n"), "markdown") : []),
    ],
  };
}

function readUnwatchChangeRequest(input: Rec, result: Rec | undefined, raw: string | undefined, running: boolean): ActivityData {
  return {
    verb: running ? "Stop watching change request" : "Stopped watching change request",
    target: changeRequestRef(text(result?.url) ?? text(input.url)), meta: result?.removed === false ? ["was not watching"] : [],
    icon: "GitPullRequest", sections: result && typeof result.removed === "boolean" || running ? [] : section(undefined, raw, "code"),
  };
}

/* ---------------------------------------------------------------- browser */

/** The host's labels for each browser tool, running and done, and the row's icon. */
const BROWSER: Record<string, [string, string, string]> = {
  list_hosts: ["List browser hosts", "Listed browser hosts", "Monitor"],
  list_tabs: ["List browser tabs", "Listed browser tabs", "AppWindow"],
  new_tab: ["Open browser tab", "Opened browser tab", "AppWindow"],
  close_tab: ["Close browser tab", "Closed browser tab", "SquareX"],
  navigate: ["Navigate", "Navigated", "Globe"],
  back: ["Go back", "Went back", "ArrowLeft"],
  forward: ["Go forward", "Went forward", "ArrowRight"],
  reload: ["Reload page", "Reloaded page", "RotateCw"],
  snapshot: ["Snapshot page", "Snapshotted page", "FileSearch"],
  screenshot: ["Take screenshot", "Took screenshot", "Camera"],
  click: ["Click element", "Clicked element", "MousePointerClick"],
  hover: ["Hover element", "Hovered element", "MousePointerClick"],
  drag: ["Drag element", "Dragged element", "MousePointerClick"],
  fill: ["Fill field", "Filled field", "TextCursorInput"],
  select: ["Select option", "Selected option", "TextCursorInput"],
  type: ["Type text", "Typed text", "Keyboard"],
  keypress: ["Press key", "Pressed key", "Keyboard"],
  upload: ["Upload files", "Uploaded files", "Upload"],
  wait: ["Wait for page", "Waited for page", "Hourglass"],
  scroll: ["Scroll page", "Scrolled page", "ArrowDownUp"],
  resize: ["Resize browser", "Resized browser", "Maximize2"],
  logs: ["Read browser logs", "Read browser logs", "ScrollText"],
  evaluate: ["Run JavaScript", "Ran JavaScript", "Code"],
};

function browserTarget(command: string, input: Rec, result: Rec | undefined): string | undefined {
  switch (command) {
    case "new_tab": case "navigate": return text(result?.url) ?? text(input.url);
    case "wait": return text(input.text) ?? text(input.url);
    case "click": case "hover": case "fill": return text(input.ref);
    case "drag": return text(input.sourceRef) && text(input.targetRef) ? `${input.sourceRef} → ${input.targetRef}` : text(input.sourceRef);
    case "select": return text(input.value) ?? text(input.ref);
    case "type": return text(input.text);
    case "keypress": return text(input.key);
    case "upload": return Array.isArray(input.filePaths) ? input.filePaths.flatMap((path) => baseName(text(path)) ?? []).join(", ") || undefined : undefined;
    case "resize": return num(input.width) && num(input.height) ? `${input.width}×${input.height}` : undefined;
    case "evaluate": return firstLine(text(input.function));
    case "snapshot": return text(result?.title) ?? text(result?.url);
    default: return undefined;
  }
}

function browserMeta(command: string, result: Rec | undefined): string[] {
  if (!result) return [];
  switch (command) {
    case "screenshot": return num(result.width) && num(result.height) ? [`${result.width}×${result.height}`] : [];
    case "list_tabs": { const tabs = records(result.tabs); return tabs ? [plural(tabs.length, "tab")] : []; }
    case "list_hosts": { const hosts = records(result.browserHosts); return hosts ? [plural(hosts.length, "host")] : []; }
    case "snapshot": { const nodes = num(record(result.stats)?.nodeCount); return nodes !== undefined ? [plural(nodes, "node")] : []; }
    case "logs": {
      const logs = records(result.console);
      const network = records(result.network);
      return logs && network ? [`${plural(logs.length, "console log")}, ${plural(network.length, "request")}`] : [];
    }
    case "evaluate": return result.truncated === true ? ["truncated"] : [];
    default: return [];
  }
}

function prettyJson(value: string): { text: string; json: boolean } {
  try { return { text: JSON.stringify(JSON.parse(value), null, 2), json: true }; } catch { return { text: value, json: false }; }
}

function browserSections(command: string, input: Rec, result: Rec | undefined, body: string | undefined): ActivitySection[] {
  const dialogs = records(result?.dialogs) ?? records(record(result?.result)?.dialogs);
  const dialogLines = dialogs?.length ? section("Dialogs", dialogs.map((dialog) =>
    `- ${[text(dialog.action), text(dialog.type)].filter(Boolean).join(" ")}${text(dialog.message) ? `: ${md(text(dialog.message)!)}` : ""}`)
    .join("\n"), "markdown") : [];
  const answer = record(result?.result);
  switch (command) {
    case "evaluate": {
      const value = text(answer?.resultJson);
      const shown = value ? prettyJson(value) : undefined;
      return [...section("Script", text(input.function), "code", "javascript"),
        ...section("Result", shown?.text, "code", shown?.json ? "json" : undefined), ...dialogLines];
    }
    case "snapshot": {
      // The tree follows the summary lines in the text; the structured answer carries it too.
      const tree = text(answer?.snapshot) ?? body?.split(/\n\n/).slice(1).join("\n\n");
      return [...facts([["Title", text(answer?.title) && md(text(answer?.title)!)], ["URL", text(answer?.url) && `<${text(answer?.url)}>`]]),
        ...section("Snapshot", tree, "code"), ...dialogLines];
    }
    case "list_tabs": {
      const tabs = records(answer?.tabs);
      if (!tabs) return section(undefined, body, "code");
      return tabs.length ? section(undefined, tabs.map((tab) => {
        const host = text(record(tab.browserHost)?.label);
        const parts = [text(tab.url) && `<${text(tab.url)}>`, host && md(host), tab.isActive === true ? "active" : undefined].filter(Boolean);
        return `- **${md(text(tab.title) ?? "Untitled")}**${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
      }).join("\n"), "markdown") : section(undefined, "No browser tabs are open.", "markdown");
    }
    case "list_hosts": {
      const hosts = records(result?.browserHosts);
      if (!hosts) return section(undefined, body, "code");
      return section(undefined, hosts.length ? hosts.map((host) =>
        `- **${md(text(host.label) ?? text(host.browserHostId) ?? "Browser")}**${host.canOpenTabs === false ? " · cannot open tabs" : ""}`)
        .join("\n") : "No browser hosts are connected.", "markdown");
    }
    case "new_tab": {
      const host = text(record(answer?.browserHost)?.label);
      const tab = text(answer?.browserId);
      return [...facts([["Host", host && md(host)], ["Tab", tab ? code(shortId(tab)) : undefined]]), ...dialogLines];
    }
    case "logs": {
      const logs = records(answer?.console);
      const network = records(answer?.network);
      if (!logs && !network) return section(undefined, body, "code");
      return [
        ...section("Console", (logs ?? []).map((entry) =>
          `${text(entry.level) ?? text(entry.type) ?? "log"} ${text(entry.text) ?? text(entry.message) ?? JSON.stringify(entry)}`).join("\n"), "code"),
        ...section("Network", (network ?? []).map((entry) =>
          [text(entry.method), num(entry.status) ?? text(entry.status), text(entry.url)].filter((part) => part !== undefined).join(" ")).join("\n"), "code"),
      ];
    }
    case "type": return [...section("Text", text(input.text), "code"), ...dialogLines];
    case "fill": return [...section("Value", text(input.value), "code"), ...dialogLines];
    case "upload": return [...(Array.isArray(input.filePaths) ? input.filePaths.flatMap((path) => section(undefined, text(path), "path")) : []), ...dialogLines];
    default: return dialogLines;
  }
}

function readBrowser(command: string, input: Rec, answer: PaseoAnswer, running: boolean): ActivityData {
  const [doing, done, icon] = BROWSER[command]!;
  const result = answer.result;
  const payload = record(result?.result) ?? result;
  return {
    verb: running ? doing : done, target: browserTarget(command, input, payload), meta: browserMeta(command, payload), icon,
    ...(answer.failure ? { failed: true, error: answer.failure } : {}),
    sections: answer.failure ? section("Script", command === "evaluate" ? text(input.function) : undefined, "code", "javascript")
      : browserSections(command, input, result, answer.body),
  };
}

/* -------------------------------------------------------------------- raw */

/**
 * The call as it came. The answer is the tool's own text (summary lines and
 * all) or, when it sent none, its structured answer; text that is JSON
 * through and through is laid out, since one line of it is unreadable.
 */
function rawCall(input: Rec, answer: PaseoAnswer): ActivityRaw | undefined {
  const args = Object.keys(input).length ? JSON.stringify(input, null, 2) : undefined;
  let output = answer.body;
  let json = false;
  if (output !== undefined) {
    try {
      const parsed = JSON.parse(output) as unknown;
      if (parsed && typeof parsed === "object") { output = JSON.stringify(parsed, null, 2); json = true; }
    } catch { /* text, kept as is */ }
  } else if (answer.result) {
    output = JSON.stringify(answer.result, null, 2);
    json = true;
  }
  if (!args && !output) return undefined;
  return { ...(args ? { input: args } : {}), ...(output ? { output } : {}), ...(json ? { outputLanguage: "json" as const } : {}) };
}

/* ------------------------------------------------------------------- read */

/** The row for one of Paseo's tools this module knows, or undefined for any other call. */
export function readPaseoTool({ name, status, detail, input }: ActivityInput): ActivityData | undefined {
  const tool = paseoToolName(name);
  if (!tool || detail.type !== "unknown") return undefined;
  const answer = paseoAnswer(detail.output, status);
  const { result, body } = answer;
  const raw = result ? JSON.stringify(result, null, 2) : body;
  const running = status === "running";
  const row = ((): ActivityData | undefined => {
    if (tool.startsWith("browser_") && tool.slice(8) in BROWSER) return readBrowser(tool.slice(8), input, answer, running);
    switch (tool) {
      case "list_schedules": return readListSchedules(result, raw);
      case "inspect_schedule": return readInspectSchedule(input, result, body, raw);
      case "schedule_logs": return readScheduleLogs(input, result, raw);
      case "create_schedule": case "update_schedule": case "delete_schedule": case "pause_schedule": case "resume_schedule":
      case "run_schedule_once": case "create_heartbeat": case "delete_heartbeat":
        return readScheduleChange(tool, input, result, raw, running);
      case "list_workspaces": return readListWorkspaces(input, result, raw);
      case "inspect_workspace": return readInspectWorkspace(input, result, raw);
      case "create_workspace": return readCreateWorkspace(input, result, raw, running);
      case "archive_workspace": return readArchiveWorkspace(input, result, raw, running);
      case "list_hosts": return readListHosts(result, raw);
      case "subscribe_change_request": return readWatchChangeRequest(input, result, raw, running);
      case "unsubscribe_change_request": return readUnwatchChangeRequest(input, result, raw, running);
      default: return undefined;
    }
  })();
  if (!row) return undefined;
  const call = rawCall(input, answer);
  // A tool that failed inside a completed call: its own words, not a body that reads as success.
  const shown = answer.failure && !row.failed ? { ...row, meta: [], failed: true, error: answer.failure, sections: [] } : row;
  return call ? { ...shown, raw: call } : shown;
}
