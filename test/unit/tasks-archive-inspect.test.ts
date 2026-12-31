import { afterEach, describe, expect, it, vi } from "vitest";
import { registerTasksServer } from "../../server/tasks/register";

vi.mock("@getpaseo/plugin/server", () => ({ execCommand: vi.fn() }));

const permissions = ["access.manage", "daemon.manage", "workspace.read", "workspace.write", "workspace.manage"];
const account = { id: "alice", service: false, permissions };
const target = { serverId: "local", workspaceId: "wks_a" };
const empty = { requestId: "a", entries: [], pageInfo: { hasMore: false, nextCursor: null, prevCursor: null } };
const archived = { agent: { id: "agent", workspaceId: "wks_a", archivedAt: "2026-10-23T00:00:00.000Z" }, project: { projectKey: "project" } };
const visible = { ...empty, entries: [archived] };
const clear = { requestId: "b", error: null, results: [{ workspaceId: "wks_a", warnings: [], error: null }] };

function setup() {
  const info = { serverId: "local", features: { workspaceArchiveWarnings: true, backgroundAgents: true, backgroundWorkspaces: true, projectlessWorkspaces: true } };
  const daemon = {
    getLastServerInfoMessage: () => info,
    fetchAgents: vi.fn().mockResolvedValue(empty),
    fetchAgentHistory: vi.fn().mockImplementation(async ({ filter }) => filter.includeArchived ? visible : empty),
    inspectWorkspaceArchive: vi.fn().mockResolvedValue(clear),
    close: vi.fn(async () => {}),
  };
  const connect = vi.fn(async () => daemon);
  const handlers = new Map<string, (input: unknown, context: unknown) => Promise<any>>();
  const stop = registerTasksServer({
    host: { id: "local" },
    registerSettings: () => ({ read: async () => ({ status: "ready", values: { enabled: true } }) }),
    addHook: () => () => {},
    handle(contract: { name: string }, run: never) { handlers.set(contract.name, run); },
  } as never, undefined, undefined, { available: () => true, connect } as never);
  const refresh = vi.fn().mockResolvedValue({ id: "wks_a", projectId: "project", archivingAt: null });
  const context = { account, origin: { sessionId: "session" }, paseo: { workspaces: { ref: () => ({ refresh }) } } };
  const access = async () => (await handlers.get("tasks.access")!({}, context)).archiveOwner;
  const inspect = async (ctx: unknown = context, owner?: string) =>
    handlers.get("tasks.inspect-workspace-archive")!({ ...target, owner: owner ?? await access(), accountId: "alice" }, ctx);
  return { daemon, info, access, inspect, context, connect, stop, refresh };
}

afterEach(() => vi.useRealTimers());

describe("owner-only workspace inspection", () => {
  it("checks both live and unavailable providers including background agents and releases the client", async () => {
    const f = setup();
    try {
      const owner = await f.access();
      expect(owner).toMatch(/^[a-f0-9]{64}$/);
      expect(await f.inspect()).toEqual({ status: "clear" });
      expect(f.daemon.fetchAgentHistory).toHaveBeenNthCalledWith(1, {
        filter: { workspaceId: "wks_a", includeBackground: true, includeArchived: true }, page: { limit: 1 },
      });
      expect(f.daemon.fetchAgentHistory.mock.invocationCallOrder[0]).toBeLessThan(f.daemon.fetchAgents.mock.invocationCallOrder[0]!);
      expect(f.daemon.fetchAgentHistory).toHaveBeenCalledTimes(2);
      for (const fetch of [f.daemon.fetchAgents, f.daemon.fetchAgentHistory]) {
        expect(fetch).toHaveBeenCalledWith({ filter: { workspaceId: "wks_a", includeBackground: true, includeArchived: false }, page: { limit: 1 } });
      }
      expect(f.daemon.inspectWorkspaceArchive).toHaveBeenCalledWith(["wks_a"]);
      expect(f.daemon.close).toHaveBeenCalledOnce();
    } finally { f.stop(); }
  });

  it("requires a real archived history entry with the caller's workspace and project, even when active lists look empty", async () => {
    const f = setup();
    try {
      for (const response of [empty, null, {}, { ...visible, error: "private" }, { ...visible, entries: [archived, archived] },
        { ...visible, pageInfo: { ...empty.pageInfo, hasMore: true } }, { ...visible, entries: [{ ...archived, project: null }] },
        { ...visible, entries: [{ ...archived, project: { projectKey: "other" } }] },
        ...[{ workspaceId: "wks_b" }, { id: "" }, { archivedAt: null }, { archivedAt: "invalid" }]
          .map((change) => ({ ...visible, entries: [{ ...archived, agent: { ...archived.agent, ...change } }] }))]) {
        f.daemon.fetchAgentHistory.mockResolvedValueOnce(response);
        expect(await f.inspect()).toEqual({ status: "blocked" });
      }
      expect(f.daemon.fetchAgents).not.toHaveBeenCalled();
      f.daemon.fetchAgentHistory.mockResolvedValueOnce({ ...visible, pageInfo: { prevCursor: null, nextCursor: "more", hasMore: true } });
      expect(await f.inspect()).toEqual({ status: "clear" });
    } finally { f.stop(); }
  });

  it("does not consult the daemon on missing or stale context, service or permission loss", async () => {
    const f = setup();
    try {
      for (const override of [
        { origin: undefined }, { origin: { sessionId: "other" } }, { account: undefined },
        { account: { ...account, id: "bob" } }, { account: { ...account, service: true } },
        { account: { ...account, service: undefined } }, { account: { ...account, permissions: permissions.join(",") } },
        ...permissions.map((p) => ({ account: { ...account, permissions: permissions.filter((item) => item !== p) } })),
      ]) expect(await f.inspect({ ...f.context, ...override })).toEqual({ status: "blocked" });
      expect(await f.inspect(undefined, "a".repeat(64))).toEqual({ status: "blocked" });
      expect(f.connect).not.toHaveBeenCalled();
    } finally { f.stop(); }
  });

  it("rejects inaccessible, projectless, or archiving workspaces", async () => {
    const f = setup();
    try {
      for (const workspace of [null, { id: "wks_a", projectId: null, archivingAt: null }, { id: "wks_a", projectId: "p", archivingAt: "now" }]) {
        f.refresh.mockResolvedValueOnce(workspace);
        expect(await f.inspect()).toEqual({ status: "blocked" });
      }
      expect(f.connect).not.toHaveBeenCalled();
    } finally { f.stop(); }
  });

  it("rejects warnings, errors and partial membership without disclosing details", async () => {
    const f = setup();
    try {
      for (const response of [{}, { ...clear, error: "private" }, { ...clear, results: [] },
        { ...clear, results: [{ ...clear.results[0], workspaceId: "other" }] },
        { ...clear, results: [{ ...clear.results[0], warnings: ["private"] }] }]) {
        f.daemon.inspectWorkspaceArchive.mockResolvedValueOnce(response);
        expect(await f.inspect()).toEqual({ status: "blocked" });
      }
      for (const fetch of [f.daemon.fetchAgents, f.daemon.fetchAgentHistory]) {
        for (const page of [null, {}, { ...empty, entries: [{ background: true }] }, { ...empty, searchTruncated: true },
          ...[{ hasMore: true }, { nextCursor: "more" }, { prevCursor: "prev" }, { totalCount: 1 }]
            .map((change) => ({ ...empty, pageInfo: { ...empty.pageInfo, ...change } }))]) {
          if (fetch === f.daemon.fetchAgentHistory) fetch.mockResolvedValueOnce(visible);
          fetch.mockResolvedValueOnce(page);
          expect(await f.inspect()).toEqual({ status: "blocked" });
        }
      }
      f.info.features.backgroundAgents = false;
      expect(await f.inspect()).toEqual({ status: "blocked" });
      f.info.features.backgroundAgents = true;
      f.info.features.workspaceArchiveWarnings = false;
      expect(await f.inspect()).toEqual({ status: "blocked" });
      f.info.features.workspaceArchiveWarnings = true;
      f.daemon.fetchAgents.mockClear();
      f.daemon.fetchAgentHistory.mockImplementationOnce(async () => { f.info.serverId = "other"; return visible; });
      expect(await f.inspect()).toEqual({ status: "blocked" });
      expect(f.daemon.fetchAgents).not.toHaveBeenCalled();
      f.info.serverId = "local";
      f.daemon.fetchAgentHistory.mockResolvedValueOnce(visible)
        .mockImplementationOnce(async () => { f.info.serverId = "other"; return empty; });
      expect(await f.inspect()).toEqual({ status: "blocked" });
      expect(f.daemon.fetchAgents).toHaveBeenCalledOnce();
    } finally { f.stop(); }
  });

  it("closes on a hung read and never resumes from the late reply", async () => {
    vi.useFakeTimers();
    const f = setup();
    try {
      let finish!: (value: unknown) => void;
      f.daemon.inspectWorkspaceArchive.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      const check = f.inspect();
      await vi.advanceTimersByTimeAsync(16_000);
      expect(await check).toEqual({ status: "blocked" });
      finish(clear);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.daemon.close).toHaveBeenCalledOnce();
      expect(f.daemon.fetchAgentHistory).not.toHaveBeenCalled();
    } finally { f.stop(); }
  });
});
