import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeProjectName, createKeyedSerial, createSessionTokenReader, createSessionTokenWatch, WATCH_AGENT_MS, WATCH_MS, type SessionAgent } from "../../server/tasks/session-tokens";
import { sessionHomes } from "../../server/session-home";
import type { SessionTokens } from "../../shared/tasks-rpc";

it("coalesces provider requests and expires token watch configuration without caching failures", async () => {
  const get = vi.fn(async () => ({ config: { providers: {} } }));
  const homes = sessionHomes({ paseo: { config: { get } } } as never, 5000);
  vi.useFakeTimers();
  try {
    get.mockRejectedValueOnce(new Error("offline"));
    await expect(homes.providers!()).rejects.toThrow("offline");
    await Promise.all([homes.providers!(), homes.providers!()]);
    vi.advanceTimersByTime(1000);
    await homes.providers!();
    expect(get).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4000);
    await homes.providers!();
    expect(get).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

const SESSION = "3f559794-3913-4502-b5b8-5a6ffb165dcb";
const THREAD = "01a142c1-8d72-7961-b1e5-f69750db7e6b";

const claudeLine = (id: string, usage: Record<string, number>) =>
  `${JSON.stringify({ type: "assistant", message: { id, usage } })}\n`;
const codexLine = (usage: Record<string, number> | null) =>
  `${JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: usage ? { total_token_usage: usage } : null } })}\n`;

let dir: string;
let claudeDir: string;
let codexDir: string;
let clock: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-session-tokens-"));
  claudeDir = join(dir, "claude");
  codexDir = join(dir, "codex");
  clock = 0;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const reader = () => createSessionTokenReader({ claudeDir, codexDir, now: () => clock });
const claudeAgent = (cwd = "/Users/dev/app") => ({ provider: "claude", cwd, createdAt: "2026-10-22T13:00:00Z", persistence: { sessionId: SESSION } });

describe("session tokens", () => {
  it("names a Claude project folder after its working directory", () => {
    expect(claudeProjectName("/Users/dev/workspace/org/beautiful-chat")).toBe("-Users-dev-workspace-org-beautiful-chat");
    expect(claudeProjectName("/repo/.worktrees/card-b3")).toBe("-repo--worktrees-card-b3");
  });

  it("sums a Claude session's messages once each, its subagents' too, and reads only what is appended", async () => {
    const project = join(claudeDir, "projects", claudeProjectName("/Users/dev/app"));
    await mkdir(join(project, SESSION, "subagents"), { recursive: true });
    const main = join(project, `${SESSION}.jsonl`);
    // A message's lines repeat its usage: counted once.
    await writeFile(main, [
      `${JSON.stringify({ type: "user", message: { content: "hi" } })}\n`,
      claudeLine("m1", { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 10 }),
      claudeLine("m1", { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 10 }),
      "not json\n",
    ].join(""));
    await writeFile(join(project, SESSION, "subagents", "agent-a.jsonl"), claudeLine("s1", { input_tokens: 5, cache_read_input_tokens: 500, output_tokens: 5 }));
    const tokens = reader();
    expect(await tokens.read(claudeAgent())).toEqual({ total: 1112 + 510, cached: 1500 });
    // A line half written waits for its end.
    const next = claudeLine("m2", { input_tokens: 1, cache_read_input_tokens: 2000, output_tokens: 9 });
    await appendFile(main, next.slice(0, 20));
    expect(await tokens.read(claudeAgent())).toEqual({ total: 1622, cached: 1500 });
    await appendFile(main, next.slice(20));
    expect(await tokens.read(claudeAgent())).toEqual({ total: 1622 + 2010, cached: 3500 });
  });

  it("finds a Claude session under another folder name (a symlinked /tmp)", async () => {
    const project = join(claudeDir, "projects", "-private-tmp-repro");
    await mkdir(project, { recursive: true });
    await writeFile(join(project, `${SESSION}.jsonl`), claudeLine("m1", { input_tokens: 3, output_tokens: 4 }));
    expect(await reader().read(claudeAgent("/tmp/repro"))).toEqual({ total: 7, cached: 0 });
  });

  it("answers a Codex rollout's last cumulative figure", async () => {
    const day = join(codexDir, "sessions", "2026", "10", "16");
    await mkdir(day, { recursive: true });
    const rollout = join(day, `rollout-2026-10-16T11-29-03-${THREAD}.jsonl`);
    await writeFile(rollout, [
      codexLine(null),
      codexLine({ input_tokens: 34_870, cached_input_tokens: 7_168, output_tokens: 215, total_tokens: 35_085 }),
      codexLine({ input_tokens: 79_586, cached_input_tokens: 41_856, output_tokens: 349, total_tokens: 79_935 }),
    ].join(""));
    const tokens = reader();
    // Found by walking the sessions when the agent's day is another one.
    const agent = { provider: "codex", cwd: "/x", createdAt: "2026-09-01T00:00:00Z", persistence: { sessionId: THREAD } };
    expect(await tokens.read(agent)).toEqual({ total: 79_935, cached: 41_856 });
    await appendFile(rollout, codexLine({ input_tokens: 90_000, cached_input_tokens: 80_000, output_tokens: 500, total_tokens: 90_500 }));
    expect(await tokens.read(agent)).toEqual({ total: 90_500, cached: 80_000 });
  });

  it("answers null for another provider, an unsafe session ID, or a session not written yet, and looks again later", async () => {
    const tokens = reader();
    expect(await tokens.read({ ...claudeAgent(), provider: "opencode" })).toBeNull();
    expect(await tokens.read({ ...claudeAgent(), persistence: { sessionId: "../../etc/passwd" } })).toBeNull();
    expect(await tokens.read({ ...claudeAgent(), persistence: null })).toBeNull();
    expect(await tokens.read(claudeAgent())).toBeNull();
    const project = join(claudeDir, "projects", claudeProjectName("/Users/dev/app"));
    await mkdir(project, { recursive: true });
    await writeFile(join(project, `${SESSION}.jsonl`), claudeLine("m1", { input_tokens: 3, output_tokens: 4 }));
    // A search in vain is not repeated on every poll.
    expect(await tokens.read(claudeAgent())).toBeNull();
    clock += 30_000;
    expect(await tokens.read(claudeAgent())).toEqual({ total: 7, cached: 0 });
  });
});

describe("session token reads at once", () => {
  it("never skips a line when two reads of one file overlap", async () => {
    const project = join(claudeDir, "projects", claudeProjectName("/Users/dev/app"));
    await mkdir(project, { recursive: true });
    const main = join(project, `${SESSION}.jsonl`);
    // Lines of one length, so a doubled offset lands exactly past the second.
    const first = claudeLine("m1", { input_tokens: 10, output_tokens: 10 });
    const second = claudeLine("m2", { input_tokens: 20, output_tokens: 20 });
    const third = claudeLine("m3", { input_tokens: 30, output_tokens: 30 });
    expect(new Set([first.length, second.length, third.length]).size).toBe(1);
    await writeFile(main, first);
    const tokens = reader();
    // A watch and a client's ask read the same file together.
    const both = await Promise.all([tokens.read(claudeAgent()), tokens.read(claudeAgent())]);
    expect(both).toEqual([{ total: 20, cached: 0 }, { total: 20, cached: 0 }]);
    await appendFile(main, second + third);
    expect(await tokens.read(claudeAgent())).toEqual({ total: 120, cached: 0 });
  });
});

describe("keyed serial", () => {
  it("runs one key's tasks in turn while another key's go ahead", async () => {
    const serial = createKeyedSerial();
    const order: string[] = [];
    let releaseA!: () => void;
    const a1 = serial("a", () => new Promise<void>((resolve) => { releaseA = resolve; }).then(() => { order.push("a1"); }));
    const a2 = serial("a", async () => { order.push("a2"); });
    const b = serial("b", async () => { order.push("b"); });
    await b;
    expect(order).toEqual(["b"]);
    releaseA();
    await Promise.all([a1, a2]);
    expect(order).toEqual(["b", "a1", "a2"]);
    // A failed task does not stop the next of its key.
    await expect(serial("a", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(serial("a", async () => "next")).resolves.toBe("next");
  });
});

describe("session token watch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const agent: SessionAgent = { provider: "claude", cwd: "/Users/dev/app", createdAt: "2026-10-22T13:00:00Z", persistence: { sessionId: SESSION } };
  const source = (refresh: () => Promise<{ agent: SessionAgent | null } | null>) => ({ agents: { ref: () => ({ refresh }) } });
  const settle = async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  };

  it("reads once per agent for every client, sends changes only, and stops with the last client", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let figure: SessionTokens | null = { total: 10, cached: 1 };
    const read = vi.fn(async () => figure);
    const refresh = vi.fn(async () => ({ agent }));
    const watch = createSessionTokenWatch({ read });
    const phone: Array<SessionTokens | null> = [];
    const desk: Array<SessionTokens | null> = [];
    const releasePhone = watch.watch("a", source(refresh), (tokens) => phone.push(tokens));
    await settle();
    expect(phone).toEqual([{ total: 10, cached: 1 }]);
    // A client that joins gets the figure at once, without a read of its own.
    const releaseDesk = watch.watch("a", source(refresh), (tokens) => desk.push(tokens));
    expect(desk).toEqual([{ total: 10, cached: 1 }]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    // Unchanged: nothing sent.
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(read).toHaveBeenCalledTimes(2);
    expect(phone).toHaveLength(1);
    figure = { total: 30, cached: 2 };
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(phone).toEqual([{ total: 10, cached: 1 }, { total: 30, cached: 2 }]);
    expect(desk).toEqual([{ total: 10, cached: 1 }, { total: 30, cached: 2 }]);
    releasePhone();
    releasePhone();
    figure = { total: 40, cached: 2 };
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(phone).toHaveLength(2);
    expect(desk).toHaveLength(3);
    releaseDesk();
    expect(watch.watching()).toEqual([]);
    const reads = read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(WATCH_MS * 5);
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it("drops a read that finishes after the last client left, and starts afresh for the next", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let finish!: (tokens: SessionTokens | null) => void;
    const read = vi.fn(() => new Promise<SessionTokens | null>((resolve) => { finish = resolve; }));
    const watch = createSessionTokenWatch({ read });
    const first: Array<SessionTokens | null> = [];
    const release = watch.watch("a", source(async () => ({ agent })), (tokens) => first.push(tokens));
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    release();
    finish({ total: 5, cached: 0 });
    await settle();
    expect(first).toEqual([]);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 3);
    expect(read).toHaveBeenCalledTimes(1);
    const second: Array<SessionTokens | null> = [];
    watch.watch("a", source(async () => ({ agent })), (tokens) => second.push(tokens));
    await settle();
    finish({ total: 6, cached: 0 });
    await settle();
    expect(second).toEqual([{ total: 6, cached: 0 }]);
    watch.stopAll();
  });

  it("sends no figure while the daemon no longer has the agent, and reads again once it does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    let current: SessionAgent | null = agent;
    let failing = false;
    const refresh = vi.fn(async () => {
      if (failing) throw new Error("daemon unreachable");
      return { agent: current };
    });
    let total = 1;
    const read = vi.fn(async () => ({ total: total++, cached: 0 }));
    const watch = createSessionTokenWatch({ read }, { now: () => Date.now() });
    const seen: Array<SessionTokens | null> = [];
    watch.watch("a", source(refresh), (tokens) => seen.push(tokens));
    await settle();
    expect(seen).toEqual([{ total: 1, cached: 0 }]);
    // A failed ask keeps the agent.
    failing = true;
    await vi.advanceTimersByTimeAsync(WATCH_AGENT_MS);
    expect(seen.at(-1)).not.toBeNull();
    failing = false;
    current = null;
    await vi.advanceTimersByTimeAsync(WATCH_AGENT_MS);
    expect(seen.at(-1)).toBeNull();
    const reads = read.mock.calls.length;
    const sent = seen.length;
    await vi.advanceTimersByTimeAsync(WATCH_AGENT_MS - WATCH_MS);
    expect(read).toHaveBeenCalledTimes(reads);
    expect(seen).toHaveLength(sent);
    current = agent;
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(read).toHaveBeenCalledTimes(reads + 1);
    expect(seen.at(-1)).not.toBeNull();
    watch.stopAll();
  });

  it("asks for the agent again every few seconds, and follows it to a new session", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    let current: SessionAgent = { ...agent, persistence: null };
    const refresh = vi.fn(async () => ({ agent: current }));
    const bySession: Record<string, SessionTokens> = { [SESSION]: { total: 9, cached: 0 }, [THREAD]: { total: 40, cached: 4 } };
    const read = vi.fn(async (seen: SessionAgent) => bySession[seen.persistence?.sessionId ?? ""] ?? null);
    const watch = createSessionTokenWatch({ read }, { now: () => Date.now() });
    const seen: Array<SessionTokens | null> = [];
    watch.watch("a", source(refresh), (tokens) => seen.push(tokens));
    await settle();
    expect(seen).toEqual([null]);
    await vi.advanceTimersByTimeAsync(WATCH_AGENT_MS - WATCH_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    current = agent;
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([null, { total: 9, cached: 0 }]);
    // The provider moved the agent to another session: its files are read from then on.
    current = { ...agent, persistence: { sessionId: THREAD } };
    await vi.advanceTimersByTimeAsync(WATCH_AGENT_MS);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(seen).toEqual([null, { total: 9, cached: 0 }, { total: 40, cached: 4 }]);
    watch.stopAll();
  });
});

it("keeps token counts separate when two Claude instances share a session ID", async () => {
  const config = { providers: {
    claude: { env: { CLAUDE_CONFIG_DIR: join(dir, "inherited") } },
    inherited: { extends: "claude" },
    work: { extends: "claude", instanceSettings: { configDir: { mode: "custom", path: join(dir, "work") } } },
    other: { extends: "claude", env: { CLAUDE_CONFIG_DIR: join(dir, "other") } },
  } };
  const tokens = createSessionTokenReader({ claudeDir, providers: async () => config.providers });
  for (const [provider, total] of [["work", 7], ["other", 11], ["inherited", 13]] as const) {
    const project = join(dir, provider, "projects", claudeProjectName(claudeAgent().cwd));
    await mkdir(project, { recursive: true });
    await writeFile(join(project, SESSION + ".jsonl"), claudeLine("m", { input_tokens: total }));
    expect(await tokens.read({ ...claudeAgent(), provider })).toEqual({ total, cached: 0 });
  }
});
