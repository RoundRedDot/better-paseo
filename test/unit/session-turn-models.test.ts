import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSessionModelReader } from "../../server/session-turn-models";
import { claudeProjectName } from "../../server/tasks/session-tokens";

let dir = "";

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "session-models-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe("session turn model reader", () => {
  it("reads per-message model and effort from a Claude session file", async () => {
    const claudeDir = join(dir, "claude");
    const cwd = "/Users/dev/project";
    const projectDir = join(claudeDir, "projects", claudeProjectName(cwd));
    await mkdir(projectDir, { recursive: true });
    await writeFile(join(projectDir, "sess-1.jsonl"), [
      JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:01.000Z", effort: "medium", message: { id: "msg_1", model: "claude-fable-5-2" } }),
      JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:02.000Z", effort: "medium", message: { id: "msg_1", model: "claude-fable-5-2" } }),
      JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:01:00.000Z", message: { id: "msg_syn", model: "<synthetic>" } }),
      JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:05:00.000Z", effort: "xhigh", message: { id: "msg_2", model: "claude-opus-5-5" } }),
    ].join("\n") + "\n");

    const reader = createSessionModelReader({ claudeDir });
    const records = await reader.read({
      provider: "claude",
      cwd,
      createdAt: "2026-12-01T10:00:00.000Z",
      persistence: { sessionId: "sess-1" },
    });
    expect(records).toEqual([
      { messageId: "msg_1", at: Date.parse("2026-12-01T10:00:02.000Z"), model: "claude-fable-5-2", thinkingOptionId: "medium" },
      { messageId: "msg_2", at: Date.parse("2026-12-01T10:05:00.000Z"), model: "claude-opus-5-5", thinkingOptionId: "xhigh" },
    ]);
  });

  it("tracks model and effort transitions across Codex turns in rollout files", async () => {
    const codexDir = join(dir, "codex");
    const createdAt = "2026-12-01T10:00:00.000Z";
    const day = new Date(Date.parse(createdAt));
    const dayDir = join(
      codexDir,
      "sessions",
      String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, "0"),
      String(day.getDate()).padStart(2, "0"),
    );
    await mkdir(dayDir, { recursive: true });
    await writeFile(join(dayDir, "rollout-2026-12-01T10-00-00-thread-1.jsonl"), [
      JSON.stringify({ type: "turn_context", timestamp: "2026-12-01T10:00:01.000Z", payload: { model: "gpt-6.1-sol", effort: "medium" } }),
      JSON.stringify({ type: "response_item", timestamp: "2026-12-01T10:00:05.000Z", payload: { type: "message", role: "assistant", id: "msg_a" } }),
      JSON.stringify({ type: "event_msg", timestamp: "2026-12-01T10:00:06.000Z", payload: { type: "task_complete" } }),
      JSON.stringify({ type: "turn_context", timestamp: "2026-12-01T10:02:00.000Z", payload: { model: "gpt-6.2-astra", effort: "high" } }),
      JSON.stringify({ type: "response_item", timestamp: "2026-12-01T10:02:10.000Z", payload: { type: "message", role: "assistant", id: "msg_b" } }),
    ].join("\n") + "\n");

    const reader = createSessionModelReader({ codexDir });
    const records = await reader.read({
      provider: "codex",
      cwd: "/Users/dev/project",
      createdAt,
      persistence: { sessionId: "thread-1" },
    });
    expect(records).toEqual([
      { messageId: "msg_a", at: Date.parse("2026-12-01T10:00:05.000Z"), model: "gpt-6.1-sol", thinkingOptionId: "medium" },
      { at: Date.parse("2026-12-01T10:00:06.000Z"), model: "gpt-6.1-sol", thinkingOptionId: "medium" },
      { messageId: "msg_b", at: Date.parse("2026-12-01T10:02:10.000Z"), model: "gpt-6.2-astra", thinkingOptionId: "high" },
    ]);
  });

  it("tracks model_change and thinking_level_change for OMP and Pi sessions", async () => {
    const ompDir = join(dir, "omp");
    const sessionDir = join(ompDir, "agent", "sessions", "-project");
    await mkdir(sessionDir, { recursive: true });
    const sessionPath = join(sessionDir, "2026-12-01T10-00-00-000Z_omp-1.jsonl");
    await writeFile(sessionPath, [
      JSON.stringify({ type: "model_change", timestamp: "2026-12-01T10:00:00.100Z", model: "google/gemini-4-carbon" }),
      JSON.stringify({ type: "thinking_level_change", timestamp: "2026-12-01T10:00:00.100Z", thinkingLevel: "medium" }),
      JSON.stringify({ type: "message", timestamp: "2026-12-01T10:00:10.000Z", message: { role: "assistant", provider: "google", model: "gemini-4-carbon" } }),
      JSON.stringify({ type: "model_change", timestamp: "2026-12-01T10:05:00.000Z", model: "google/gemini-4-neon" }),
      JSON.stringify({ type: "thinking_level_change", timestamp: "2026-12-01T10:05:00.000Z", thinkingLevel: "high" }),
      JSON.stringify({ type: "message", timestamp: "2026-12-01T10:05:10.000Z", message: { role: "assistant", provider: "google", model: "gemini-4-neon" } }),
    ].join("\n") + "\n");

    const reader = createSessionModelReader({ ompDir });
    const records = await reader.read({
      provider: "omp",
      cwd: "/Users/dev/project",
      createdAt: "2026-12-01T10:00:00.000Z",
      persistence: { sessionId: "omp-1", nativeHandle: sessionPath },
    });
    expect(records).toEqual([
      { at: Date.parse("2026-12-01T10:00:10.000Z"), model: "google/gemini-4-carbon", thinkingOptionId: "medium" },
      { at: Date.parse("2026-12-01T10:05:10.000Z"), model: "google/gemini-4-neon", thinkingOptionId: "high" },
    ]);
  });
});

it("uses the managed Codex home for a named account", async () => {
  const provider = "codex-work";
  const folder = join(dir, "providers", provider, "sessions", "2026", "12", "01");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "rollout-thread-1.jsonl"), [
    JSON.stringify({ type: "turn_context", payload: { model: "work-model" } }),
    JSON.stringify({ type: "event_msg", timestamp: "2026-12-01T10:00:06Z", payload: { type: "task_complete" } }),
  ].join("\n") + "\n");
  const reader = createSessionModelReader({ paseoHome: dir, providers: async () => ({
    codex: { env: { CODEX_HOME: join(dir, "inherited") } },
    inherited: { extends: "codex" },
    [provider]: { extends: "codex", instanceSettings: { codexHome: { mode: "managed" } } },
  }) });
  expect(await reader.read({ provider, cwd: "/repo", createdAt: "2026-12-01T10:00:00Z", persistence: { sessionId: "thread-1" } }))
    .toMatchObject([{ model: "work-model" }]);
  const inherited = join(dir, "inherited", "sessions", "2026", "12", "01");
  await mkdir(inherited, { recursive: true });
  await writeFile(join(inherited, "rollout-thread-1.jsonl"), [
    JSON.stringify({ type: "turn_context", payload: { model: "base-model" } }),
    JSON.stringify({ type: "event_msg", timestamp: "2026-12-01T10:00:06Z", payload: { type: "task_complete" } }),
  ].join("\n") + "\n");
  expect(await reader.read({ provider: "inherited", cwd: "/repo", createdAt: "2026-12-01T10:00:00Z", persistence: { sessionId: "thread-1" } }))
    .toMatchObject([{ model: "base-model" }]);
});
