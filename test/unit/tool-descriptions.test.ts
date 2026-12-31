import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createToolDescriptionReader, registerToolDescriptionsServer, type ToolDescriptionAgent } from "../../server/tool-descriptions";
import { claudeProjectName } from "../../server/tasks/session-tokens";
import type { PluginServerContext } from "@getpaseo/plugin/server";

let dir = "";
let clock = 0;

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "tool-descriptions-")); clock = 1_000; });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const CWD = "/Users/dev/project";

function assistantLine(blocks: Array<{ id: string; input: Record<string, unknown>; name?: string }>): string {
  return JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      content: blocks.map((block) => ({ type: "tool_use", id: block.id, name: block.name ?? "Bash", input: block.input })),
    },
  });
}

async function writeSession(claudeDir: string, sessionId: string, lines: string[], group = claudeProjectName(CWD)): Promise<string> {
  const projectDir = join(claudeDir, "projects", group);
  await mkdir(projectDir, { recursive: true });
  const path = join(projectDir, `${sessionId}.jsonl`);
  await writeFile(path, lines.join("\n") + "\n");
  return path;
}

function agent(overrides: Partial<ToolDescriptionAgent> = {}): ToolDescriptionAgent {
  return { provider: "claude", cwd: CWD, persistence: { sessionId: "sess-1" }, ...overrides };
}

describe("tool description reader", () => {
  it("returns the description each Claude Bash call carried, by call ID", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [
      JSON.stringify({ type: "user", message: { role: "user", content: "跑一下测试" } }),
      assistantLine([
        { id: "call_a", input: { command: "npm test", description: "运行单元测试" } },
        { id: "call_b", input: { command: "ls" } },
      ]),
      assistantLine([{ id: "call_c", input: { command: "npm run lint", description: "  检查代码风格  " }, name: "Bash" }]),
      "not json",
    ]);

    const reader = createToolDescriptionReader({ claudeDir });
    const found = await reader.read(agent(), ["call_a", "call_b", "call_c", "call_missing"]);
    expect(found).toEqual({ call_a: "运行单元测试", call_c: "检查代码风格" });
  });

  it("finds the session file under another project folder when the cwd slug differs", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])], "some-other-slug");
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a"])).toEqual({ call_a: "列出文件" });
  });

  it("sees tools a subagent ran in its own session file", async () => {
    const claudeDir = join(dir, "claude");
    const main = await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const subagents = join(main.slice(0, -".jsonl".length), "subagents");
    await mkdir(subagents, { recursive: true });
    await writeFile(join(subagents, "agent-1.jsonl"), [
      JSON.stringify({ isSidechain: true, type: "assistant", message: { content: [{ type: "tool_use", id: "call_s", name: "Bash", input: { command: "rg x", description: "搜索 x" } }] } }),
    ].join("\n") + "\n");
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a", "call_s"])).toEqual({ call_a: "列出文件", call_s: "搜索 x" });
  });

  it("reads appended lines on the next call without losing earlier ones", async () => {
    const claudeDir = join(dir, "claude");
    const path = await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a"])).toEqual({ call_a: "列出文件" });
    await writeFile(path, [
      assistantLine([{ id: "call_b", input: { command: "pwd", description: "显示当前目录" } }]),
    ].join("\n") + "\n", { flag: "a" });
    expect(await reader.read(agent(), ["call_a", "call_b"])).toEqual({ call_a: "列出文件", call_b: "显示当前目录" });
  });

  it("returns nothing for another provider or a missing session", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const reader = createToolDescriptionReader({ claudeDir, now: () => clock });
    expect(await reader.read(agent({ provider: "codex" }), ["call_a"])).toEqual({});
    expect(await reader.read(agent({ persistence: { sessionId: "missing" } }), ["call_a"])).toEqual({});
    // A file that shows up after a miss is found once the retry window passes.
    clock += 5_000;
    await writeSession(claudeDir, "missing", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    expect(await reader.read(agent({ persistence: { sessionId: "missing" } }), ["call_a"])).toEqual({ call_a: "列出文件" });
  });

  it("skips a malformed line that mentions tool_use and description", async () => {
    const claudeDir = join(dir, "claude");
    const path = join(claudeDir, "projects", claudeProjectName(CWD), "sess-1.jsonl");
    await mkdir(join(claudeDir, "projects", claudeProjectName(CWD)), { recursive: true });
    await writeFile(path, [
      '{"type":"assistant","message":{"content":[{"type":"tool_use","description":',
      assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }]),
    ].join("\n") + "\n");
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a"])).toEqual({ call_a: "列出文件" });
  });

  it("keeps only shell tool descriptions", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [
      assistantLine([
        { id: "call_bash", name: "Bash", input: { command: "ls", description: "列出文件" } },
        { id: "call_shell", name: "shell", input: { command: "ls", description: "小写 shell" } },
        { id: "call_agent", name: "Agent", input: { description: "探索代码库", prompt: "go" } },
        { id: "call_monitor", name: "Monitor", input: { description: "等待任务", command: "sleep 1" } },
      ]),
    ]);
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_bash", "call_shell", "call_agent", "call_monitor"])).toEqual({
      call_bash: "列出文件",
      call_shell: "小写 shell",
    });
  });

  it("handles concurrent reads of one session without losing lines", async () => {
    const claudeDir = join(dir, "claude");
    const blocks = Array.from({ length: 200 }, (_, index) => ({
      id: `call_${index}`, input: { command: "ls", description: `描述 ${index}` },
    }));
    await writeSession(claudeDir, "sess-1", [assistantLine(blocks)]);
    const reader = createToolDescriptionReader({ claudeDir });
    const callIds = blocks.map((block) => block.id);
    const [first, second] = await Promise.all([
      reader.read(agent(), callIds),
      reader.read(agent(), callIds),
    ]);
    expect(first).toEqual(Object.fromEntries(blocks.map((block) => [block.id, block.input.description])));
    expect(second).toEqual(first);
  });

  it("finds subagent files created after the first read", async () => {
    const claudeDir = join(dir, "claude");
    const main = await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_s"] )).toEqual({});
    const subagents = join(main.slice(0, -".jsonl".length), "subagents");
    await mkdir(subagents, { recursive: true });
    await writeFile(join(subagents, "agent-2.jsonl"), [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "call_s", name: "Bash", input: { command: "rg x", description: "搜索 x" } }] } }),
    ].join("\n") + "\n");
    expect(await reader.read(agent(), ["call_s"])).toEqual({ call_s: "搜索 x" });
  });

  it("follows a custom provider that extends Claude to its configured session home", async () => {
    const claudeDir = join(dir, "custom-claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "自定义目录" } }])]);
    const reader = createToolDescriptionReader({
      providers: async () => ({ "my-claude": { extends: "claude", env: { CLAUDE_CONFIG_DIR: claudeDir } } }),
    });
    expect(await reader.read(agent({ provider: "my-claude" }), ["call_a"])).toEqual({ call_a: "自定义目录" });
  });

  it("skips subagent files once the main session answered every requested call", async () => {
    const claudeDir = join(dir, "claude");
    const main = await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    // A directory named like a subagent file: stat works, reading it throws, so a scan would fail the call.
    await mkdir(join(main.slice(0, -".jsonl".length), "subagents", "bad.jsonl"), { recursive: true });
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a"])).toEqual({ call_a: "列出文件" });
  });

  it("waits for a partial last line to finish before reading it", async () => {
    const claudeDir = join(dir, "claude");
    const path = join(claudeDir, "projects", claudeProjectName(CWD), "sess-1.jsonl");
    await mkdir(join(claudeDir, "projects", claudeProjectName(CWD)), { recursive: true });
    const first = assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }]);
    const second = assistantLine([{ id: "call_b", input: { command: "pwd", description: "显示当前目录" } }]);
    await writeFile(path, `${first}\n${second.slice(0, 20)}`);
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a", "call_b"])).toEqual({ call_a: "列出文件" });
    await writeFile(path, `${second.slice(20)}\n`, { flag: "a" });
    expect(await reader.read(agent(), ["call_a", "call_b"])).toEqual({ call_a: "列出文件", call_b: "显示当前目录" });
  });

  it("keeps the main session's descriptions when one subagent path cannot be read", async () => {
    const claudeDir = join(dir, "claude");
    const main = await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    // A directory named like a subagent file: stat works, reading it throws.
    await mkdir(join(main.slice(0, -".jsonl".length), "subagents", "bad.jsonl"), { recursive: true });
    const reader = createToolDescriptionReader({ claudeDir });
    expect(await reader.read(agent(), ["call_a"])).toEqual({ call_a: "列出文件" });
  });
});

describe("tools.descriptions server registration", () => {
  function register(claudeDir: string) {
    const handlers = new Map<string, (input: unknown, context: unknown) => Promise<unknown>>();
    const server = { handle: (contract: { name: string }, handler: never) => { handlers.set(contract.name, handler); } } as unknown as PluginServerContext;
    registerToolDescriptionsServer(server, createToolDescriptionReader({ claudeDir }));
    return handlers.get("tools.descriptions")!;
  }

  it("looks the agent up through the caller's scoped daemon on every request", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const call = register(claudeDir);
    let refreshes = 0;
    const paseo = {
      agents: {
        ref: () => ({
          refresh: async () => {
            refreshes += 1;
            return { agent: { provider: "claude", cwd: CWD, persistence: { sessionId: "sess-1" } } };
          },
        }),
      },
    };
    expect(await call({ agentId: "a1", callIds: ["call_a"] }, { paseo })).toEqual({ descriptions: { call_a: "列出文件" } });
    expect(await call({ agentId: "a1", callIds: ["call_a", "call_b"] }, { paseo })).toEqual({ descriptions: { call_a: "列出文件" } });
    expect(refreshes).toBe(2);
  });

  it("requires workspace.read when the caller is an account", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const call = register(claudeDir);
    let refreshes = 0;
    const paseo = {
      agents: {
        ref: () => ({
          refresh: async () => {
            refreshes += 1;
            return { agent: { provider: "claude", cwd: CWD, persistence: { sessionId: "sess-1" } } };
          },
        }),
      },
    };
    await expect(call({ agentId: "a1", callIds: ["call_a"] }, { paseo, account: { id: "u1", permissions: [] } }))
      .rejects.toThrow("This action requires workspace.read");
    expect(refreshes).toBe(0);
    expect(await call({ agentId: "a1", callIds: ["call_a"] }, { paseo, account: { id: "u1", permissions: ["workspace.read"] } }))
      .toEqual({ descriptions: { call_a: "列出文件" } });
  });

  it("propagates an agent lookup denial from the scoped daemon", async () => {
    const claudeDir = join(dir, "claude");
    await writeSession(claudeDir, "sess-1", [assistantLine([{ id: "call_a", input: { command: "ls", description: "列出文件" } }])]);
    const call = register(claudeDir);
    const paseo = { agents: { ref: () => ({ refresh: async () => { throw new Error("Agent not available in this session"); } }) } };
    await expect(call({ agentId: "a1", callIds: ["call_a"] }, { paseo })).rejects.toThrow("Agent not available in this session");
  });
});
