import { describe, expect, it } from "vitest";
import { classifyTool, type ToolCallView } from "../../client/tools/classify";
import { summarizeTool } from "../../client/tools/summarize";

// Shapes as the daemon answers (`paseo-tools.ts`, `browser-tools/tools.ts`), in
// each provider's wrapping: Claude and Codex carry `structuredContent`, OMP
// names the tool bare and carries `details`, and some text answers lead with
// `key=value` summary lines. Values are made up.

type Output = Record<string, unknown> | string;
const call = (name: string, input: Record<string, unknown>, output: Output | null, status = "completed"): ToolCallView =>
  classifyTool({ name, callId: `c-${name}`, status, detail: { type: "unknown", input, output } });
const row = (view: ToolCallView) => summarizeTool(view);
const sections = (view: ToolCallView) => view.activity?.sections ?? [];
const bodyText = (view: ToolCallView) => sections(view).map((s) => `${s.label ?? ""}\n${s.text}`).join("\n\n");
/** Claude and Codex: text blocks plus the structured answer. */
const structured = (value: unknown, textBlock = JSON.stringify(value)) => ({ content: [{ type: "text", text: textBlock }], structuredContent: value });
/** OMP: text blocks plus `details`. */
const omp = (value: unknown, textBlock = JSON.stringify(value)) => ({ content: [{ type: "text", text: textBlock }], details: value });
const pad = (n: number) => String(n).padStart(2, "0");
const local = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

describe("workspace tools", () => {
  it("lists what create_workspace made, not its JSON", () => {
    const view = call("create_workspace", { isolation: "worktree", path: "/Users/dev/acme/.worktrees/fix-login", title: "Fix login" },
      omp({ workspaceId: "wks_new1", projectId: "prj_1", cwd: "/Users/dev/acme/.worktrees/fix-login", isolation: "worktree",
        kind: "worktree", title: "Fix login", background: false, parentWorkspaceId: "wks_parent1", metadata: {} }));
    expect(row(view)).toMatchObject({ verb: "Created workspace", target: "Fix login", meta: ["worktree"] });
    const [list, directory, ...rest] = sections(view);
    expect(list!.text).toBe("- **Isolation** worktree\n- **Parent** `wks_parent1`\n- **ID** `wks_new1`");
    expect(directory).toEqual({ label: "Directory", text: "/Users/dev/acme/.worktrees/fix-login", format: "path" });
    expect(rest).toEqual([]);
  });

  it("names the workspace it is creating from the request", () => {
    expect(row(call("mcp__paseo__create_workspace", { isolation: "local", path: "/Users/dev/acme" }, null, "running")))
      .toMatchObject({ verb: "Creating workspace", target: "acme", meta: ["local"] });
  });

  it("lists workspaces one per line, with the query and how many of how many", () => {
    const view = call("paseo.list_workspaces", { query: "login" }, structured({ totalCount: 57, hasMore: true, workspaces: [
      { workspaceId: "wks_a", projectId: "p", project: "acme", name: "fix/login", branch: "fix/login", cwd: "/x", isolation: "worktree", updatedAt: "" },
      { workspaceId: "wks_b", projectId: "p", project: "acme_web", name: "Login *copy*", cwd: "/y", isolation: "local", updatedAt: "", background: true },
    ] }));
    expect(row(view)).toMatchObject({ verb: "Workspaces", target: "login", meta: ["2 of 57 workspaces"] });
    expect(sections(view)[0]!.text).toBe("- **fix/login** · acme · `fix/login`\n- **Login \\*copy\\*** · acme\\_web · background");
  });

  it("reads list_workspaces behind its summary line", () => {
    const view = call("list_workspaces", {}, { content: [{ type: "text", text: `workspaces_count=1\n\n${JSON.stringify({ workspaces: [
      { workspaceId: "wks_a", project: "acme", name: "main", cwd: "/x", isolation: "local" }] })}` }] });
    expect(row(view).meta).toEqual(["1 workspace"]);
    expect(sections(view)[0]!.text).toBe("- **main** · acme");
  });

  it("says where an archived workspace's directory was kept and why", () => {
    const view = call("archive_workspace", { workspaceId: "wks_old" }, omp({ workspaceId: "wks_old", archivedAgentIds: ["a1", "a2"],
      removedDirectory: false, directoryLeftBehind: { path: "/Users/dev/acme/.worktrees/old", reason: "uncommitted changes" } }));
    expect(row(view)).toMatchObject({ verb: "Archived workspace", target: "wks_old", meta: ["2 agents", "directory kept"] });
    expect(bodyText(view)).toContain("- **Directory** kept: uncommitted changes");
    expect(sections(view).at(-1)).toEqual({ label: "Directory kept", text: "/Users/dev/acme/.worktrees/old", format: "path" });
  });
});

const SCHEDULE = {
  id: "316d13cb", name: "Nightly report", prompt: "Summarise **yesterday's** errors.",
  cadence: { type: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
  target: { type: "new-agent", config: { provider: "omp", cwd: "/Users/dev/acme", modeId: "full", model: "acme-flash", archiveOnFinish: true } },
  status: "paused", createdAt: "2026-10-29T07:23:40.488Z", updatedAt: "2026-12-09T16:01:35.524Z", nextRunAt: null,
  lastRunAt: "2026-12-09T01:20:59.758Z", pausedAt: "2026-12-09T16:01:35.524Z", expiresAt: null, maxRuns: null,
  runs: Array.from({ length: 7 }, (_, i) => ({
    id: `run-${i}`, scheduledFor: `2026-12-0${i + 1}T01:00:00.000Z`, startedAt: `2026-12-0${i + 1}T01:00:05.000Z`,
    endedAt: `2026-12-0${i + 1}T01:04:05.000Z`, status: i === 6 ? "failed" : "succeeded", agentId: null, output: null,
    error: i === 6 ? "Provider exited\nstack…" : null,
  })),
};

describe("schedule and heartbeat tools", () => {
  it("lays out an inspected schedule instead of its run ids", () => {
    const summary = `runs_count=7\nruns_ids=${SCHEDULE.runs.map((r) => r.id).join(",")}\n\n{"id": "316d13cb", "prompt": "Summ…[truncated 2.8 KB]"}`;
    const view = call("paseo.inspect_schedule", { id: "316d13cb" }, structured(SCHEDULE, summary));
    expect(row(view)).toMatchObject({ verb: "Inspect schedule", target: "Nightly report", meta: ["paused", "7 runs"] });
    const [list, directory, prompt, runs] = sections(view);
    expect(list!.text).toContain("- **Status** paused");
    expect(list!.text).toContain("- **Cadence** `0 9 * * *` Asia/Shanghai");
    expect(list!.text).toContain(`- **Last run** ${local(SCHEDULE.lastRunAt)}`);
    expect(list!.text).toContain("- **Runs as** `omp` · `acme-flash` · `full`");
    expect(list!.text).not.toMatch(/Next run|Expires|Max runs/);
    expect(directory).toMatchObject({ label: "Directory", text: "/Users/dev/acme" });
    expect(prompt).toEqual({ label: "Prompt", text: SCHEDULE.prompt, format: "markdown" });
    expect(runs!.label).toBe("Recent runs (5 of 7)");
    const lines = runs!.text.split("\n");
    expect(lines).toHaveLength(5);
    // Newest first; a failed run says why in a line.
    expect(lines[0]).toBe(`- ${local("2026-12-07T01:00:05.000Z")} · failed · 4m · Provider exited`);
    expect(bodyText(view)).not.toContain("runs_ids");
  });

  it("keeps the summary line's run count when there is no record", () => {
    expect(row(call("paseo.inspect_schedule", { id: "316d13cb" }, "runs_count=37\nruns_ids=a,b")))
      .toMatchObject({ target: "316d13cb", meta: ["37 runs"] });
  });

  it("shows a schedule's runs and its latest output", () => {
    const runs = [{ ...SCHEDULE.runs[0], output: "All quiet." }, SCHEDULE.runs[1]];
    const view = call("mcp__paseo__schedule_logs", { id: "316d13cb" }, structured({ runs }));
    expect(row(view)).toMatchObject({ verb: "Schedule logs", meta: ["2 runs"] });
    expect(sections(view)[0]!.text.split("\n")).toHaveLength(2);
    expect(sections(view)[1]).toEqual({ label: "Latest output", text: "All quiet.", format: "markdown" });
  });

  it("shows a created heartbeat's cadence and prompt while it is created and after", () => {
    const input = { name: "Daily check", cron: "0 10 * * *", timezone: "Asia/Singapore", maxRuns: 1, expiresIn: "192h", prompt: "Read the **logs**." };
    const pending = call("paseo.create_heartbeat", input, null, "running");
    expect(row(pending)).toMatchObject({ verb: "Creating heartbeat", target: "Daily check" });
    expect(sections(pending)[0]!.text).toBe("- **Cadence** `0 10 * * *` Asia/Singapore\n- **Max runs** 1\n- **Expires in** 192h");
    expect(sections(pending)[1]).toEqual({ label: "Prompt", text: "Read the **logs**.", format: "markdown" });

    const { runs: _runs, ...summary } = SCHEDULE;
    const made = call("paseo.create_heartbeat", input, structured({ ...summary, name: "Daily check", status: "active",
      target: { type: "agent", agentId: "6cbc2e26-45f7-41d5-a267-eaca19779814" }, nextRunAt: "2026-12-12T02:00:00.000Z", maxRuns: 1 }));
    expect(row(made)).toMatchObject({ verb: "Created heartbeat", target: "Daily check", meta: [] });
    expect(sections(made)[0]!.text).toContain(`- **Next run** ${local("2026-12-12T02:00:00.000Z")}`);
    expect(sections(made)[0]!.text).toContain("- **Runs as** agent `6cbc2e26`");
  });

  it("deletes a heartbeat without a `{ success: true }` body", () => {
    const view = call("paseo.delete_heartbeat", { id: "f66b76ea" }, structured({ success: true }));
    expect(row(view)).toMatchObject({ verb: "Deleted heartbeat", target: "f66b76ea" });
    expect(sections(view)).toEqual([]);
  });

  it("adds the cadence and next run to listed schedules", () => {
    const view = call("list_schedules", {}, omp({ schedules: [{ ...SCHEDULE, status: "active", nextRunAt: "2026-12-12T01:00:00.000Z" }] }));
    expect(sections(view)[0]!.text).toBe(`- Nightly report · active · \`0 9 * * *\` Asia/Shanghai · next ${local("2026-12-12T01:00:00.000Z")} · \`316d13cb\``);
  });
});

describe("list_hosts", () => {
  it("names this host and each remote one", () => {
    const view = call("mcp__paseo__list_hosts", {}, { content: [], structuredContent: { self: { serverId: "srv_self", label: "build-host" }, hosts: [
      { registrationId: "r1", serverId: "srv_r1", label: "studio", status: "online", version: "0.20.3", error: null },
      { registrationId: "r2", serverId: null, label: null, targetDescription: "relay: lab", status: "error", error: { code: "x", message: "Unreachable" } },
    ] } });
    expect(row(view)).toMatchObject({ verb: "Hosts", target: "build-host", meta: ["2 remote hosts, 1 online"] });
    expect(sections(view)[0]!.text).toBe("- **build-host** · this host · `srv_self`\n- **studio** · online · v0.20.3 · `srv_r1`\n" +
      "- **relay: lab** · error · Unreachable");
  });

  it("says when there are no remote hosts, from OMP's summary-line answer", () => {
    const value = { self: { serverId: "srv_self", label: "build-host" }, hosts: [] };
    expect(row(call("list_hosts", {}, omp(value, `hosts_count=0\n\n${JSON.stringify(value)}`))))
      .toMatchObject({ target: "build-host", meta: ["no remote hosts"] });
  });
});

describe("change request watches", () => {
  const STATUS = { url: "https://github.com/acme/web/pull/12", state: "open", headSha: "1f891d1d421d07e67f4d641d54280c116622ec0e",
    checksState: "pending", reviewDecision: "REVIEW_REQUIRED", subscribed: true, stale: false, checks: [
      { id: "c1", name: "validate", state: "pending", url: "https://github.com/acme/web/actions/runs/1" },
      { id: "c2", name: "lint_[fast]", state: "passed" },
    ] };

  it("reads a watch as the PR's state and checks", () => {
    const view = call("subscribe_change_request", { url: STATUS.url }, omp(STATUS, `checks_count=2\nchecks_ids=c1,c2\n\n${JSON.stringify(STATUS, null, 2)}`));
    expect(row(view)).toMatchObject({ verb: "Watching change request", target: "acme/web#12", meta: ["open", "checks pending"] });
    const [list, checks] = sections(view);
    expect(list!.text).toContain("- **Checks** pending (1 pending, 1 passed)");
    expect(list!.text).toContain("- **Review** review required");
    expect(list!.text).toContain("- **Head** `1f891d1`");
    expect(checks).toEqual({ label: "Checks", format: "markdown",
      text: "- [validate](https://github.com/acme/web/actions/runs/1) · pending\n- lint\\_\\[fast\\] · passed" });
  });

  it("names a GitLab merge request by its project", () => {
    expect(row(call("paseo.subscribe_change_request", { url: "https://gitlab.example.com/group/app/-/merge_requests/7" }, null, "running")))
      .toMatchObject({ verb: "Watch change request", target: "group/app!7" });
  });

  it("stops a watch without a body", () => {
    const view = call("unsubscribe_change_request", { url: STATUS.url }, omp({ url: STATUS.url, removed: true }));
    expect(row(view)).toMatchObject({ verb: "Stopped watching change request", target: "acme/web#12", meta: [] });
    expect(sections(view)).toEqual([]);
    expect(row(call("unsubscribe_change_request", { url: STATUS.url }, omp({ url: STATUS.url, removed: false }))).meta)
      .toEqual(["was not watching"]);
  });
});

describe("browser tools", () => {
  const context = { agentId: "a", cwd: "/Users/dev/acme", workspaceId: "wks_1" };
  const ok = (result: Record<string, unknown>, summary: string) => structured({ ok: true, result, context }, summary);

  it("shows a script and its result, not the summary sentence", () => {
    const fn = "() => ({ step: document.title })";
    const view = call("paseo.browser_evaluate", { browserId: "b1", function: fn },
      ok({ command: "evaluate", browserId: "b1", resultJson: '{"step":"STEP 05"}', truncated: false }, 'Browser evaluate returned:\n{"step":"STEP 05"}'));
    expect(row(view)).toMatchObject({ verb: "Ran JavaScript", target: fn, meta: [] });
    expect(sections(view)).toEqual([
      { label: "Script", text: fn, format: "code", language: "javascript" },
      { label: "Result", text: '{\n  "step": "STEP 05"\n}', format: "code", language: "json" },
    ]);
  });

  it("marks a screenshot that failed though the call completed (OMP)", () => {
    const view = call("browser_screenshot", { browserId: "b1" }, omp({ ok: false, context,
      error: { message: "The tab has not painted yet. Retry the screenshot.", code: "screenshot_no_frame", retryable: true } },
    "The tab has not painted yet. Retry the screenshot."));
    expect(view).toMatchObject({ tool: "activity", status: "failed", error: "The tab has not painted yet. Retry the screenshot." });
    expect(row(view)).toMatchObject({ verb: "Took screenshot", tone: "danger" });
  });

  it("gives a screenshot's size and an opened tab's URL", () => {
    expect(row(call("mcp__paseo__browser_screenshot", { browserId: "b1" },
      ok({ command: "screenshot", browserId: "b1", mimeType: "image/png", width: 780, height: 1688 }, "Captured browser screenshot (780x1688)."))))
      .toMatchObject({ verb: "Took screenshot", meta: ["780×1688"] });
    const tab = call("browser_new_tab", { url: "http://127.0.0.1:18765/index.html" }, omp({ ok: true, context, result: { command: "new_tab",
      browserId: "de9d80c1-9820", url: "http://127.0.0.1:18765/index.html", browserHost: { browserHostId: "h", label: "build-host · Window 1" } } }));
    expect(row(tab)).toMatchObject({ verb: "Opened browser tab", target: "http://127.0.0.1:18765/index.html" });
    expect(sections(tab)[0]!.text).toBe("- **Host** build-host · Window 1\n- **Tab** `de9d80c1`");
  });

  it("lists tabs, hosts, logs and a page snapshot", () => {
    expect(sections(call("paseo.browser_list_tabs", {}, ok({ command: "list_tabs", tabs: [] }, "No Paseo browser tabs are open."))))
      .toEqual([{ text: "No browser tabs are open.", format: "markdown" }]);
    const tabs = call("paseo.browser_list_tabs", {}, ok({ command: "list_tabs", tabs: [
      { browserId: "b1", title: "Docs", url: "https://docs.example.com/", isActive: true, browserHost: { label: "build-host" } }] }, "Found 1"));
    expect(row(tabs).meta).toEqual(["1 tab"]);
    expect(sections(tabs)[0]!.text).toBe("- **Docs** · <https://docs.example.com/> · build-host · active");

    const hosts = call("paseo.browser_list_hosts", {}, structured({ browserHosts: [
      { browserHostId: "h1", label: "build-host · Window 1", canOpenTabs: true }, { browserHostId: "h2", label: "lab", canOpenTabs: false }] }));
    expect(row(hosts)).toMatchObject({ verb: "Listed browser hosts", meta: ["2 hosts"] });
    expect(sections(hosts)[0]!.text).toBe("- **build-host · Window 1**\n- **lab** · cannot open tabs");

    const logs = call("paseo.browser_logs", { browserId: "b1", maxEntries: 5 }, ok({ command: "logs", browserId: "b1",
      console: [{ level: "error", text: "Boom" }], network: [{ url: "http://127.0.0.1:8874/", method: "GET", status: 200 }] }, "Read 1 console log and 1 network entry."));
    expect(row(logs).meta).toEqual(["1 console log, 1 request"]);
    expect(sections(logs)).toEqual([{ label: "Console", text: "error Boom", format: "code" },
      { label: "Network", text: "GET 200 http://127.0.0.1:8874/", format: "code" }]);

    const page = call("browser_snapshot", { browserId: "b1" }, omp({ ok: true, context, result: { command: "snapshot", browserId: "b1",
      title: "Sign in", url: "https://app.example.com/login", snapshot: '- document "Sign in"', stats: { nodeCount: 204, refCount: 10 } } }));
    expect(row(page)).toMatchObject({ verb: "Snapshotted page", target: "Sign in", meta: ["204 nodes"] });
    expect(sections(page).at(-1)).toEqual({ label: "Snapshot", text: '- document "Sign in"', format: "code" });
  });

  it("names what an action acted on", () => {
    const done = (tool: string, input: Record<string, unknown>) => row(call(`paseo.browser_${tool}`, input, null, "running"));
    expect(done("resize", { browserId: "b", width: 1440, height: 900 })).toMatchObject({ verb: "Resize browser", target: "1440×900" });
    expect(done("click", { browserId: "b", ref: "@e3" })).toMatchObject({ verb: "Click element", target: "@e3" });
    expect(done("wait", { browserId: "b", text: "Ready" })).toMatchObject({ verb: "Wait for page", target: "Ready" });
    expect(done("drag", { browserId: "b", sourceRef: "@e1", targetRef: "@e2" })).toMatchObject({ target: "@e1 → @e2" });
    expect(done("upload", { browserId: "b", ref: "@e4", filePaths: ["/tmp/a.png", "/tmp/b.png"] })).toMatchObject({ target: "a.png, b.png" });
  });
});

it("marks a Paseo tool that answered with an MCP error", () => {
  const view = call("mcp__paseo__inspect_workspace", { workspaceId: "wks_gone" },
    { content: [{ type: "text", text: "Workspace wks_gone not found" }], isError: true });
  expect(view).toMatchObject({ status: "failed", error: "Workspace wks_gone not found" });
  expect(sections(view)).toEqual([]);
});

describe("failures and older answers seen in real timelines", () => {
  it("reads OMP's failure text past its empty `details`", () => {
    const made = call("create_workspace", { isolation: "local", path: "/Users/dev/acme", title: "Acme" },
      { content: [{ type: "text", text: '{"serverId":"srv_1","error":"Unknown project: prj_x","code":"unknown_project"}' }], details: {} }, "failed");
    expect(made).toMatchObject({ status: "failed", error: "Unknown project: prj_x" });
    expect(sections(made)).toEqual([]);
    expect(row(made)).toMatchObject({ verb: "Created workspace", target: "Acme", meta: [] });

    const waited = call("browser_wait", { browserId: "b1", timeoutMs: 5000 }, { content: [{ type: "text",
      text: '[\n  {\n    "code": "custom",\n    "path": [],\n    "message": "browser_wait requires exactly one of text or url"\n  }\n]' }], details: {} }, "failed");
    expect(waited).toMatchObject({ status: "failed", error: "browser_wait requires exactly one of text or url" });
  });

  it("names an older daemon's listed workspace by its directory, and stops after 50", () => {
    const workspaces = Array.from({ length: 205 }, (_, i) => ({ workspaceId: `wks_${i}`, projectId: "remote:github.com/acme/app",
      cwd: "/Users/dev/acme-app", isolation: "local", kind: "local_checkout", title: `Task ${i}`, background: false }));
    const view = call("paseo.list_workspaces", {}, structured({ workspaces }));
    expect(row(view).meta).toEqual(["205 workspaces"]);
    const lines = sections(view)[0]!.text.split("\n");
    expect(lines[0]).toBe("- **Task 0** · acme-app");
    expect(lines).toHaveLength(51);
    expect(lines[50]).toBe("- … 155 more");
  });

  it("says nothing about a directory archiving left alone", () => {
    const view = call("archive_workspace", { workspaceId: "wks_1" }, omp({ workspaceId: "wks_1", archivedAgentIds: [], removedDirectory: false }));
    expect(sections(view)[0]!.text).toBe("- **Agents archived** 0\n- **ID** `wks_1`");
  });
});
