import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTitleGenerator, registerTitleGeneration } from "../../server/tasks/title-generation";
import { helperRestrictionsFor, restrictedHelperConfig } from "../../server/helper-restrictions";
import { DEFAULT_TITLE_PROMPT, titleGenerationSettingsSchema, titleLanguageRpc, titleModelsRpc } from "../../shared/title-generation";

// Codex helpers read the user's Codex config; keep tests off the real one.
beforeEach(() => { vi.stubEnv("CODEX_HOME", "/nonexistent/better-paseo-test-codex-home"); });
afterEach(() => { vi.unstubAllEnvs(); });

const directories: string[] = [];
// The restriction fields every helper config carries; the fixture lists no modes.
const restricted = (provider: string) => {
  const restrictions = helperRestrictionsFor(provider, []);
  if (!restrictions.supported) throw new Error(`${provider} is not restricted`);
  return restrictedHelperConfig(restrictions);
};
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "title-generation-"));
  directories.push(directory);
  const run = vi.fn(async (_prompt: string, _options: { timeoutMs: number }) => ({ status: "idle", lastMessage: "Updated 中文 title", error: null as string | null }));
  const archive = vi.fn(async () => ({ error: null as string | null }));
  const live = { handler: null as ((event: unknown) => void) | null, unsubscribe: vi.fn() };
  const subscribe = vi.fn((handler: (event: unknown) => void) => {
    live.handler = handler;
    return Object.assign(live.unsubscribe, { ready: Promise.resolve() });
  });
  const create = vi.fn(async () => ({ id: "helper", run, timeline: { subscribe }, waitForFinish: run, respondToPermission: vi.fn(async () => {}), refresh: vi.fn(async () => null) }));
  const workspace = vi.fn(async () => ({ agents: { create }, archive }));
  const original = { project: { projectKey: "source-project" } as { projectKey: string } | null, agent: { title: "Original", cwd: directory, workspaceId: "source-ws", archivedAt: null as string | null,
    provider: "codex", model: "gpt-5.5" as string | null, thinkingOptionId: "high" as string | null, effectiveThinkingOptionId: "xhigh" as string | null } };
  const refresh = vi.fn(async () => original);
  const timeline = vi.fn(async (_options: { direction: string; cursor?: { epoch: string; seq: number } }) => ({
    error: null,
    hasOlder: false,
    hasNewer: false,
    endCursor: null as { epoch: string; seq: number } | null,
    startCursor: null as { epoch: string; seq: number } | null,
    entries: [
      { item: { type: "user_message", text: "Fix the card title" } },
      { item: { type: "assistant_message", text: "Diagnosed the warning" } },
      { item: { type: "tool_call", text: "PRIVATE_TOOL_OUTPUT" } },
      { item: { type: "user_message", text: "Now change the settings" } },
      { item: { type: "assistant_message", text: "Updated the settings" } },
    ].map((entry, index) => ({ ...entry, seqStart: index + 1 })),
  }));
  const listModels = vi.fn(async (_provider: string) => ({ error: null as string | null, models: [
    { id: "claude-haiku-5-5", thinkingOptions: [{ id: "off", label: "Off" }, { id: "high", label: "High" }] },
  ] }));
  const refreshWorkspace = vi.fn(async (): Promise<{ projectId: string; name: string } | null> => ({ projectId: "source-project", name: "Other workspace" }));
  const setTitle = vi.fn(async (_title: string) => ({ title: _title }));
  const snapshot = vi.fn(async (): Promise<{ entries: Array<{ provider: string; enabled: boolean; status: string; modes?: unknown[] }> }> => ({ entries: [{ provider: "codex", enabled: true, status: "ready" }, { provider: "claude", enabled: true, status: "ready" }] }));
  const listModes = vi.fn(async (_provider: string): Promise<{ error: string | null; modes?: unknown[] }> => ({ error: null, modes: [] }));
  const api = { providers: { listModels, listModes, snapshot }, agents: { ref: vi.fn(() => ({ refresh, timeline: { refetch: timeline } })) }, workspaces: { create: workspace, ref: () => ({ refresh: refreshWorkspace, setTitle }) } } as unknown as PaseoApi;
  const values = titleGenerationSettingsSchema.parse({ customModel: true, disableThinking: false, provider: "claude", model: "claude-haiku-5-5", prompt: "Use an actionable title" });
  const read = vi.fn(async () => ({ status: "ready" as const, revision: "1", values }));
  const rename = vi.fn(async () => ({ ok: true, error: null as string | null }));
  const canRename = vi.fn(() => true);
  const deleteHelper = vi.fn(async (_id: string) => {});
  const delay = vi.fn(async (_ms: number) => {});
  const service = createTitleGenerator({ settings: { read, subscribe: () => () => {} }, rename, directory, canRename, deleteHelper, delay });
  const state = (mode: "apply" | "preview" = "apply") => service.request({ agentId: "source", action: "status", mode }, api);
  const start = (mode: "apply" | "preview" = "apply", language?: "en" | "zh" | "zh-TW") => service.request({ agentId: "source", action: "start", mode, language }, api);
  const settle = async (mode: "apply" | "preview" = "apply") => { await expect.poll(() => state(mode).state).not.toBe("running"); return state(mode); };
  return { api, service, directory, run, archive, create, live, subscribe, workspace, original, refresh, refreshWorkspace, setTitle, timeline, listModels, listModes, snapshot, values, read, rename, canRename, deleteHelper, delay, state, start, settle };
}

describe("background title generation", () => {
  it("creates the helper agent in the background so its completion raises no attention", async () => {
    const f = await fixture();
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ background: true, title: "Title generator" }));
  });

  it("restores the recorded title only while the generated title remains current", async () => {
    const f = await fixture();
    f.start();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
    f.original.agent.title = "Updated 中文 title";
    expect(await f.service.undo({ agentId: "source", title: "Updated 中文 title", previousTitle: "Original" }, f.api)).toEqual({ ok: true, error: null });
    expect(f.rename).toHaveBeenLastCalledWith("source", "Original");
    f.original.agent.title = "Another edit";
    expect(await f.service.undo({ agentId: "source", title: "Updated 中文 title", previousTitle: "Original" }, f.api)).toMatchObject({ ok: false });
    expect(f.rename).toHaveBeenCalledTimes(2);
  });

  it("does not offer an undo when the original persisted title is empty", async () => {
    const f = await fixture();
    f.original.agent.title = "";
    f.start();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title" });
  });
  it("passes custom language instructions unchanged when no request language is provided", async () => {
    const f = await fixture();
    f.values.prompt = "Write the title in Japanese.";
    f.start("preview");
    expect(await f.settle("preview")).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[0]![0].split("\n\n")[0]).toBe(f.values.prompt);
  });

  it.each([["zh", "Simplified Chinese"], ["zh-TW", "Traditional Chinese"], ["en", "English"]] as const)("prefers the %s request language for the default prompt without leaking to later requests", async (language, name) => {
    const f = await fixture();
    f.values.prompt = DEFAULT_TITLE_PROMPT;
    f.start("apply", language);
    expect(await f.settle("apply")).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[0]![0]).toContain(`Prefer ${name}, the user's interface language.`);
    expect(f.run.mock.calls[0]![0]).not.toContain("Use the language of the first user message.");
    f.start("preview");
    expect(await f.settle("preview")).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[1]![0].split("\n\n")[0]).toBe(DEFAULT_TITLE_PROMPT);
  });

  it("defers to custom prompt language instructions when a request language is supplied", async () => {
    const f = await fixture();
    f.values.prompt = "Write the title in Japanese.";
    f.start("preview", "zh");
    expect(await f.settle("preview")).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[0]![0].split("\n\n").slice(0, 2).join("\n\n")).toBe(
      "Prefer Simplified Chinese, the user's interface language, unless the following custom instructions specify a language.\n\nWrite the title in Japanese.",
    );
  });

  it.each(["apply", "preview"] as const)("rejects a recycled workspace before reading history or creating a helper (%s)", async (mode) => {
    const f = await fixture();
    f.original.agent.cwd = join(f.directory, "recycled-worktree");
    f.start(mode);
    expect(await f.settle(mode)).toMatchObject({ state: "error", error: expect.stringContaining("directory_missing") });
    expect(f.timeline).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("rechecks the working directory after generation before writing the title", async () => {
    const f = await fixture();
    f.run.mockImplementationOnce(async () => {
      f.original.agent.cwd = join(f.directory, "recycled-during-generation");
      return { status: "idle", lastMessage: "New title", error: null };
    });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("directory_missing") });
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("rejects an unavailable provider without provisioning a helper", async () => {
    const f = await fixture();
    f.snapshot.mockResolvedValue({ entries: [{ provider: "claude", enabled: false, status: "unavailable" }] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("provider_unavailable") });
    expect(f.workspace).not.toHaveBeenCalled();
  });
  it("streams previews and cleans up without renaming, separately from direct updates", async () => {
    const f = await fixture();
    let finish!: () => void;
    f.run.mockImplementationOnce(() => new Promise((resolve) => {
      f.live.handler!({ agentId: "helper", event: { type: "timeline", provider: "claude", item: { type: "assistant_message", text: "Preview", messageId: "m1" } } });
      finish = () => resolve({ status: "idle", lastMessage: "Preview title", error: null });
    }));
    f.start("preview");
    await expect.poll(() => f.state("preview")).toMatchObject({ state: "running", text: "Preview" });
    expect(f.state()).toEqual({ state: "idle" });
    expect(f.rename).not.toHaveBeenCalled();
    finish();
    expect(await f.settle("preview")).toEqual({ state: "done", title: "Preview title" });
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.original.agent.title).toBe("Original");
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
    expect(f.state("preview")).toEqual({ state: "done", title: "Preview title" });
  });

  it("deletes the created helper after archiving on success and failure", async () => {
    const f = await fixture();
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.deleteHelper).toHaveBeenCalledExactlyOnceWith("helper");
    expect(f.archive.mock.invocationCallOrder[0]).toBeLessThan(f.deleteHelper.mock.invocationCallOrder[0]!);
    f.run.mockResolvedValueOnce({ status: "error", lastMessage: "", error: "Provider failed" });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: "Provider failed" });
    expect(f.deleteHelper).toHaveBeenCalledTimes(2);
  });

  it("keeps a generated title when helper deletion fails", async () => {
    const f = await fixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    f.deleteHelper.mockRejectedValueOnce(new Error("Delete failed"));
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Delete failed"));
    log.mockRestore();
  });

  it("does not rename after a preview failure", async () => {
    const f = await fixture();
    f.run.mockResolvedValue({ status: "error", lastMessage: "Partial title", error: "Provider failed" });
    f.start("preview");
    expect(await f.settle("preview")).toEqual({ state: "error", error: "Provider failed" });
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("disables title thinking by default, including existing settings", () => {
    expect(titleGenerationSettingsSchema.parse({}).disableThinking).toBe(true);
    expect(titleGenerationSettingsSchema.parse({ provider: "claude", model: "haiku" }).disableThinking).toBe(true);
  });

  it.each([
    { ids: ["high", "off", "low"], expected: "off" },
    { ids: ["high", "none", "low"], expected: "none" },
    { ids: ["medium", "disabled"], expected: "disabled" },
    { ids: ["high", "low", "medium"], expected: "low" },
    { ids: ["low", "minimal", "high"], expected: "minimal" },
    { ids: ["high", "medium"], expected: "medium" },
    { ids: [], expected: undefined },
  ])("uses a supported off or minimum thinking option: $ids", async ({ ids, expected }) => {
    const f = await fixture();
    f.values.disableThinking = true;
    f.values.thinkingOptionId = "high";
    f.listModels.mockResolvedValue({ error: null, models: [{ id: f.values.model, thinkingOptions: ids.map((id) => ({ id, label: id })) }] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.listModels).toHaveBeenCalledExactlyOnceWith("claude");
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: {
      ...restricted("claude"), provider: "claude/claude-haiku-5-5", systemPrompt: expect.any(String), ...(expected ? { thinkingOptionId: expected } : {}),
    } }));
  });

  it("overrides inherited thinking with the source model's supported minimum", async () => {
    const f = await fixture();
    f.values.customModel = false;
    f.values.disableThinking = true;
    f.listModels.mockResolvedValue({ error: null, models: [{ id: f.original.agent.model!, thinkingOptions: [{ id: "low", label: "Low" }, { id: "high", label: "High" }] }] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.listModels).toHaveBeenCalledExactlyOnceWith("codex");
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ thinkingOptionId: "low" }) }));
  });

  it("does not query the catalog when the thinking override is off", async () => {
    const f = await fixture();
    f.values.thinkingOptionId = "high";
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.listModels).not.toHaveBeenCalled();
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ thinkingOptionId: "high" }) }));
  });

  it.each([true, false])("does not start a helper when the model catalog is unavailable (error: %s)", async (error) => {
    const f = await fixture();
    f.values.disableThinking = true;
    f.listModels.mockResolvedValue({ error: error ? "Catalog unavailable" : null, models: [] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error" });
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("defaults existing settings to following the card agent", () => {
    expect(titleGenerationSettingsSchema.parse({ provider: "claude", model: "haiku" }).customModel).toBe(false);
  });

  it.each(["xhigh", null])("follows the source provider, model and thinking level (effective: %s)", async (effectiveThinkingOptionId) => {
    const f = await fixture();
    f.values.customModel = false;
    f.values.provider = "";
    f.values.model = "";
    f.values.thinkingOptionId = "off";
    f.original.agent.effectiveThinkingOptionId = effectiveThinkingOptionId;
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: {
      provider: "codex/gpt-5.5", thinkingOptionId: effectiveThinkingOptionId ?? "high", systemPrompt: expect.any(String),
    } }));
  });

  it("uses the source model default when its thinking level is unset", async () => {
    const f = await fixture();
    f.values.customModel = false;
    f.original.agent.thinkingOptionId = null;
    f.original.agent.effectiveThinkingOptionId = null;
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: { provider: "codex/gpt-5.5", systemPrompt: expect.any(String) } }));
  });

  it("reports a missing source model without substituting custom settings", async () => {
    const f = await fixture();
    f.values.customModel = false;
    f.original.agent.model = null;
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("no model") });
    expect(f.workspace).not.toHaveBeenCalled();
  });

  it("exposes each selectable model's thinking options and default in the settings catalog", async () => {
    const handle = vi.fn();
    registerTitleGeneration({ registerSettings: vi.fn(), handle, addHook: vi.fn() } as unknown as Parameters<typeof registerTitleGeneration>[0], vi.fn(), () => true, vi.fn());
    const models = handle.mock.calls.find(([contract]) => contract.name === titleModelsRpc.name)![1];
    const paseo = { providers: {
      snapshot: async () => ({ entries: [{ provider: "claude", enabled: true, label: "Claude" }, { provider: "codex-newapi", enabled: true, label: "Codex (NewAPI)" }, { provider: "omp", enabled: true }, { provider: "cursor", enabled: false, label: "Cursor" }] }),
      listModels: async () => ({ error: null, models: [
        { id: "haiku", label: "Haiku", thinkingOptions: [{ id: "off", label: "Off", description: "No thinking" }], defaultThinkingOptionId: "off" },
        { id: "old", label: "Old" },
        { id: "hidden", label: "Hidden", isSelectable: false },
      ] }),
    } };
    expect(await models({ provider: "claude" }, { paseo })).toEqual({ providers: ["claude", "codex-newapi", "omp"], providerLabels: { claude: "Claude", "codex-newapi": "Codex (NewAPI)" }, models: [
      { id: "haiku", label: "Haiku", thinkingOptions: [{ id: "off", label: "Off" }], defaultThinkingOptionId: "off" },
      { id: "old", label: "Old", thinkingOptions: [], defaultThinkingOptionId: null },
    ], error: null });
  });

  it("keeps existing settings on the model default and forwards an explicitly selected thinking level", async () => {
    const f = await fixture();
    expect(f.values.thinkingOptionId).toBe("");
    f.values.thinkingOptionId = "off";
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ thinkingOptionId: "off" }) }));
  });

  it("returns immediately, deduplicates starts, uses the configured model and updates only after cleanup", async () => {
    const f = await fixture();
    expect(f.state()).toEqual({ state: "idle" });
    expect(f.start()).toEqual({ state: "running" });
    expect(f.start()).toEqual({ state: "running" });
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
    expect(f.workspace).toHaveBeenCalledExactlyOnceWith({ source: { kind: "directory", path: f.directory, projectId: "source-project" }, background: true, title: "Title generation" });
    expect(f.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ config: { ...restricted("claude"), provider: "claude/claude-haiku-5-5", systemPrompt: expect.stringContaining("Do not use tools") } }));
    expect(f.run.mock.calls[0]).toEqual([expect.stringContaining("Use an actionable title"), { timeoutMs: 60_000 }]);
    expect(f.run.mock.calls[0]?.[0]).toContain("Fix the card title");
    expect(f.run.mock.calls[0]?.[0]).not.toContain("PRIVATE_TOOL_OUTPUT");
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.archive.mock.invocationCallOrder[0]).toBeLessThan(f.rename.mock.invocationCallOrder[0]!);
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
  });

  it("keeps overlapping first and recent rounds only once and excludes tool calls", async () => {
    const f = await fixture();
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[0]?.[0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages: [
      { role: "user_message", text: "Fix the card title" },
      { role: "assistant_message", text: "Diagnosed the warning" },
      { role: "user_message", text: "Now change the settings" },
      { role: "assistant_message", text: "Updated the settings" },
    ] })}`);
    expect(f.timeline).toHaveBeenCalledWith({ direction: "after", projection: "projected", limit: 12 });
    expect(f.timeline).toHaveBeenCalledWith({ direction: "tail", projection: "projected", limit: 12 });
  });

  it.each([1, 4, 5, 7])("selects the first round and last four of %s rounds, retaining every assistant message", async (count) => {
    const f = await fixture();
    const entries = Array.from({ length: count }, (_, index) => [
      { item: { type: "user_message", text: `Request ${index + 1}` } },
      { item: { type: "assistant_message", text: `Progress ${index + 1}` } },
      { item: { type: "tool_call", text: "PRIVATE_TOOL_OUTPUT" } },
      { item: { type: "reasoning", text: "PRIVATE_REASONING" } },
      { item: { type: "assistant_message", text: `Reply ${index + 1}` } },
    ]).flat().map((entry, index) => ({ ...entry, seqStart: index + 1 }));
    f.timeline.mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, startCursor: null, endCursor: null, entries });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    const messages = entries.filter(({ item }, index) => (Math.floor(index / 5) === 0 || Math.floor(index / 5) >= count - 4) &&
      (item.type === "user_message" || item.type === "assistant_message")).map(({ item }) => ({ role: item.type, text: item.text }));
    expect(f.run.mock.calls[0]?.[0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages })}`);
  });

  it("pages both ends across tools and split replies without dropping round boundaries", async () => {
    const f = await fixture();
    const entries = Array.from({ length: 7 }, (_, index) => [
      { item: { type: "user_message", text: `Request ${index + 1}` } },
      ...Array.from({ length: 14 }, () => ({ item: { type: "tool_call", text: "PRIVATE_TOOL_OUTPUT" } })),
      { item: { type: "assistant_message", text: `Progress ${index + 1}` } },
      { item: { type: "assistant_message", text: `Reply ${index + 1}` } },
    ]).flat().map((entry, index) => ({ ...entry, seqStart: index + 1 }));
    f.timeline.mockImplementation(async ({ direction, cursor }) => {
      const start = direction === "after" ? cursor?.seq ?? 0 : Math.max(0, (cursor ? cursor.seq - 1 : entries.length) - 12);
      const page = entries.slice(start, start + 12);
      return { error: null, hasOlder: start > 0, hasNewer: start + 12 < entries.length,
        startCursor: { epoch: "timeline", seq: page[0]!.seqStart }, endCursor: { epoch: "timeline", seq: page.at(-1)!.seqStart }, entries: page };
    });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.timeline.mock.calls.some(([options]) => options.direction === "after" && options.cursor)).toBe(true);
    expect(f.timeline.mock.calls.some(([options]) => options.direction === "before" && options.cursor)).toBe(true);
    const messages = entries.filter(({ item }, index) => (Math.floor(index / 17) === 0 || Math.floor(index / 17) >= 3) &&
      (item.type === "user_message" || item.type === "assistant_message")).map(({ item }) => ({ role: item.type, text: item.text }));
    expect(f.run.mock.calls[0]?.[0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages })}`);
  });

  it("includes a latest user round that has no assistant reply yet", async () => {
    const f = await fixture();
    const entries = Array.from({ length: 7 }, (_, index) => [
      { item: { type: "user_message", text: `Request ${index + 1}` } },
      ...(index === 6 ? [] : [{ item: { type: "assistant_message", text: `Reply ${index + 1}` } }]),
    ]).flat().map((entry, index) => ({ ...entry, seqStart: index + 1 }));
    f.timeline.mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, startCursor: null, endCursor: null, entries });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    const messages = [...entries.slice(0, 2), ...entries.slice(6)].map(({ item }) => ({ role: item.type, text: item.text }));
    expect(f.run.mock.calls[0]?.[0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages })}`);
  });

  it("does not merge distinct rounds that happen to contain identical text", async () => {
    const f = await fixture();
    const entries = Array.from({ length: 6 }, () => [
      { item: { type: "user_message", text: "Same request" } },
      { item: { type: "assistant_message", text: "Same reply" } },
    ]).flat().map((entry, index) => ({ ...entry, seqStart: index + 1 }));
    f.timeline.mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, startCursor: null, endCursor: null, entries });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(JSON.parse(f.run.mock.calls[0]![0].split("\n\n")[1]!).messages).toHaveLength(10);
  });

  it("does not provision a helper when reading the conversation fails", async () => {
    const f = await fixture();
    f.timeline.mockRejectedValueOnce(new Error("Timeline unavailable"));
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Timeline unavailable" });
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("reports an empty conversation when the daemon advertises more rows without cursors", async () => {
    const f = await fixture();
    f.timeline.mockResolvedValue({ error: null, entries: [], hasOlder: false, hasNewer: true, startCursor: null, endCursor: null });
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "This agent has no conversation to summarize." });
    expect(f.timeline).toHaveBeenCalledTimes(2);
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("still rejects a nonempty page that advertises more rows without a cursor", async () => {
    const f = await fixture();
    f.timeline.mockResolvedValue({ error: null, entries: [{ item: { type: "user_message", text: "Request" }, seqStart: 1 }], hasOlder: false, hasNewer: true, startCursor: null, endCursor: null });
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Could not read the conversation." });
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("streams the helper's reply into the running state, then settles on the whole title", async () => {
    const f = await fixture();
    const chunk = (item: Record<string, unknown>) => f.live.handler!({ agentId: "helper", event: { type: "timeline", provider: "claude", item } });
    let finish!: () => void;
    f.run.mockImplementationOnce(() => new Promise((resolve) => {
      chunk({ type: "reasoning", text: "Thinking" });
      chunk({ type: "assistant_message", text: "Updated ", messageId: "m1" });
      finish = () => {
        chunk({ type: "assistant_message", text: "中文 title", messageId: "m1" });
        resolve({ status: "idle", lastMessage: "Updated 中文 title", error: null });
      };
    }));
    f.start();
    await expect.poll(() => f.state()).toEqual({ state: "running", helperId: "helper", text: "Updated " });
    expect(f.subscribe.mock.invocationCallOrder[0]).toBeLessThan(f.run.mock.invocationCallOrder[0]!);
    finish();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
    expect(f.live.unsubscribe).toHaveBeenCalledTimes(1);
    // A late chunk cannot reopen the settled job.
    chunk({ type: "assistant_message", text: " again" });
    expect(f.state()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
  });

  it("streams the whole title, then saves it a second after the stream ends", async () => {
    const f = await fixture();
    let wake!: () => void;
    f.delay.mockImplementationOnce(() => new Promise<void>((resolve) => (wake = resolve)));
    // No live chunks reached the job: the settled reply still streams whole before the save.
    f.subscribe.mockImplementationOnce(() => { throw new Error("No live timeline"); });
    f.start();
    await expect.poll(() => f.delay.mock.calls.length).toBe(1);
    expect(f.delay).toHaveBeenCalledWith(1000);
    expect(f.state()).toEqual({ state: "running", helperId: "helper", text: "Updated 中文 title" });
    expect(f.rename).not.toHaveBeenCalled();
    wake();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
    // The source is read again after the wait, so a manual rename meanwhile still wins.
    expect(f.delay.mock.invocationCallOrder[0]).toBeLessThan(f.refresh.mock.invocationCallOrder[1]!);
  });

  it("does not wait to return a preview", async () => {
    const f = await fixture();
    f.start("preview");
    expect(await f.settle("preview")).toEqual({ state: "done", title: "Updated 中文 title" });
    expect(f.delay).not.toHaveBeenCalled();
  });

  it("starts over when the helper begins a different message", async () => {
    const { appendTitleChunk } = await import("../../server/tasks/title-generation");
    const event = (text: string, messageId?: string) => ({ agentId: "helper", event: { type: "timeline", provider: "claude", item: { type: "assistant_message", text, messageId } } }) as Parameters<typeof appendTitleChunk>[1];
    const first = appendTitleChunk({ text: "" }, event("Draft", "m1"))!;
    expect(appendTitleChunk(first, event(" title"))).toEqual({ text: "Draft title", messageId: "m1" });
    expect(appendTitleChunk(first, event("Final", "m2"))).toEqual({ text: "Final", messageId: "m2" });
    expect(appendTitleChunk(first, { agentId: "helper", event: { type: "subscription_restored" }, subscriptionId: "s" })).toBeNull();
  });

  it("still settles when the helper's live timeline is unavailable", async () => {
    const f = await fixture();
    f.subscribe.mockImplementationOnce(() => { throw new Error("No live timeline"); });
    f.start();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
  });

  it("requires explicit model configuration and a conversation without provisioning resources", async () => {
    const f = await fixture();
    f.values.model = "";
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("settings first") });
    expect(f.workspace).not.toHaveBeenCalled();
    f.values.model = "claude-haiku-5-5";
    f.timeline.mockResolvedValue({ error: null, entries: [], hasOlder: false, hasNewer: false, startCursor: null, endCursor: null });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("no conversation") });
    expect(f.workspace).not.toHaveBeenCalled();
  });

  it.each(["timeout", "permission", "error"])("archives a %s result and keeps the original title", async (status) => {
    const f = await fixture();
    f.run.mockResolvedValue({ status, lastMessage: "Ignore this result", error: null });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining(status) });
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.rename).not.toHaveBeenCalled();
  });

  it.each(["", "Title\nExplanation", "x".repeat(81)])("rejects an invalid generated title without overwriting the original", async (lastMessage) => {
    const f = await fixture();
    f.run.mockResolvedValue({ status: "idle", lastMessage, error: null });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error" });
    expect(f.archive).toHaveBeenCalledTimes(1);
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("preserves a manual title change while the helper was working", async () => {
    const f = await fixture();
    f.refresh.mockResolvedValueOnce(f.original).mockResolvedValueOnce({ ...f.original, agent: { ...f.original.agent, title: "Edited manually" } });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("title changed") });
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.archive).toHaveBeenCalledTimes(1);
  });

  it("archives after provider startup failure and allows an explicit retry", async () => {
    const f = await fixture();
    f.create.mockRejectedValueOnce(new Error("Provider unavailable"));
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Provider unavailable" });
    expect(f.archive).toHaveBeenCalledTimes(1);
    f.start();
    expect(await f.settle()).toEqual({ state: "done", title: "Updated 中文 title", previousTitle: "Original" });
    expect(f.rename).toHaveBeenCalledTimes(1);
  });

  it("does not rename when background workspaces are unsupported or cleanup fails", async () => {
    const f = await fixture();
    f.workspace.mockRejectedValueOnce(new Error("Update the host to use background workspaces."));
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("Update the host") });
    f.archive.mockResolvedValueOnce({ error: "Archive failed" });
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Could not archive the title helper: Archive failed" });
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("reports a failed rename after releasing the helper", async () => {
    const f = await fixture();
    f.rename.mockResolvedValueOnce({ ok: false, error: "Agent not found" });
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Agent not found" });
    expect(f.archive).toHaveBeenCalledTimes(1);
  });

  it("preserves both generation and cleanup errors", async () => {
    const f = await fixture();
    f.create.mockRejectedValueOnce(new Error("Provider offline"));
    f.archive.mockRejectedValueOnce(new Error("Archive offline"));
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("Provider offline; Could not archive the title helper: Archive offline") });
    expect(f.rename).not.toHaveBeenCalled();
  });

  it.each(["apply", "preview"] as const)("blocks title generation when the source workspace is unavailable (%s)", async (mode) => {
    const f = await fixture();
    f.original.agent.archivedAt = "2026-10-27T00:00:00Z";
    f.refreshWorkspace.mockResolvedValue(null);
    f.start(mode);
    expect(await f.settle(mode)).toEqual({ state: "error", error: expect.stringContaining("workspace_unavailable") });
    expect(f.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.original.agent.archivedAt).toBe("2026-10-27T00:00:00Z");
    expect(f.archive).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("generates a title for a projectless task without passing a project ID", async () => {
    const f = await fixture();
    f.original.project = null;
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.workspace).toHaveBeenCalledExactlyOnceWith({ source: { kind: "directory", path: f.directory }, background: true, title: "Title generation" });
    expect(f.rename).toHaveBeenCalledOnce();
  });

  it("keeps the workspace check when applying a manually generated title", async () => {
    const f = await fixture();
    f.refreshWorkspace.mockResolvedValueOnce({ projectId: "source-project", name: "Original" }).mockResolvedValue(null);
    f.start();
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("workspace_unavailable") });
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("can apply a title when the source was archived during generation", async () => {
    const f = await fixture();
    f.refresh.mockResolvedValueOnce(f.original).mockResolvedValueOnce({ ...f.original, agent: { ...f.original.agent, archivedAt: "2026-10-27T00:00:00Z" } });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
  });

  it("checks rename availability before starting a model", async () => {
    const f = await fixture();
    f.canRename.mockReturnValueOnce(false);
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "This host cannot update agent titles." });
    expect(f.workspace).not.toHaveBeenCalled();
  });
});

describe("title when the first message starts", () => {
  const FIRST_PROMPT = "  Fix the   card title\nwith details";
  async function first(entries = [{ turnId: "t1" as string | undefined, item: { type: "user_message", text: FIRST_PROMPT } }]) {
    const f = await fixture();
    f.values.afterFirstReply = true;
    f.original.agent.title = "Fix the card title";
    f.timeline.mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null, entries: entries.map((entry, index) => ({ ...entry, seqStart: index + 1 })) } as never);
    const started = (turnId: string | null = "t1", cwd = "/projects/app") =>
      f.service.afterTurnStart({ agent: { id: "source", workspaceId: "source-ws", parentAgentId: null, provider: "codex", cwd, title: f.original.agent.title, background: false, metadata: {} }, turnId }, f.api);
    return { ...f, started };
  }

  it("is off by default and does not read the agent when disabled", async () => {
    expect(titleGenerationSettingsSchema.parse({}).afterFirstReply).toBe(false);
    const f = await first();
    f.values.afterFirstReply = false;
    expect(await f.started()).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
  });

  it("keeps the first message language when legacy clients sync conflicting locales", async () => {
    const text = "修复 Markdown 链接样式";
    const f = await first([{ turnId: "t1", item: { type: "user_message", text } }]);
    f.values.prompt = DEFAULT_TITLE_PROMPT;
    f.original.agent.title = text;
    vi.stubEnv("PASEO_HOME", f.directory);
    const handle = vi.fn();
    const addHook = vi.fn();
    registerTitleGeneration({ registerSettings: () => ({ read: f.read }), handle, addHook } as unknown as Parameters<typeof registerTitleGeneration>[0], f.rename, f.canRename, f.deleteHelper);
    const sync = handle.mock.calls.find(([contract]) => contract.name === titleLanguageRpc.name)![1];
    expect(sync({ language: "zh" })).toEqual({ ok: true });
    expect(sync({ language: "en" })).toEqual({ ok: true });
    const start = addHook.mock.calls.find(([name]) => name === "agent.turn.before")![1];
    await start({ agent: { ...f.original.agent, id: "source", cwd: "/projects/app" }, turnId: "t1" }, { paseo: f.api });
    await expect.poll(() => f.rename.mock.calls.length, { timeout: 3000 }).toBe(1);
    expect(f.run.mock.calls[0]![0]).toBe(`${DEFAULT_TITLE_PROMPT}\n\n${JSON.stringify({ messages: [{ role: "user_message", text }] })}`);
  });

  it("keeps automatic first-message titles on the first message language even after a manual request specifies a locale", async () => {
    const text = "Speed up 100x and halve codebase";
    const f = await first([{ turnId: "t1", item: { type: "user_message", text } }]);
    f.values.prompt = DEFAULT_TITLE_PROMPT;
    f.original.agent.title = text;
    f.service.request({ agentId: "other", action: "start", mode: "preview", language: "zh" }, f.api);
    await expect.poll(() => f.service.request({ agentId: "other", action: "status", mode: "preview" }, f.api).state).toBe("done");
    expect(f.run.mock.calls[0]![0]).toContain("Prefer Simplified Chinese, the user's interface language.");
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[1]![0]).toBe(`${DEFAULT_TITLE_PROMPT}\n\n${JSON.stringify({ messages: [{ role: "user_message", text }] })}`);
  });

  it("saves an automatic title if the workspace archives while the helper runs", async () => {
    const f = await first();
    f.refreshWorkspace.mockResolvedValueOnce({ projectId: "source-project", name: "Original" }).mockResolvedValue(null);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
    expect(f.setTitle).not.toHaveBeenCalled();
  });

  it("updates the workspace only when its current name matches the original task title", async () => {
    const f = await first();
    f.refreshWorkspace.mockResolvedValue({ projectId: "source-project", name: "Fix the card title" });
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.setTitle).toHaveBeenCalledExactlyOnceWith("Updated 中文 title");
    expect(f.rename.mock.invocationCallOrder[0]).toBeLessThan(f.setTitle.mock.invocationCallOrder[0]!);
  });

  it("keeps a different workspace name and does not sync manual title generation", async () => {
    const f = await first();
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.setTitle).not.toHaveBeenCalled();
    f.refreshWorkspace.mockResolvedValue({ projectId: "source-project", name: "Fix the card title" });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.setTitle).not.toHaveBeenCalled();
  });

  it("does not update the workspace if the task rename fails", async () => {
    const f = await first();
    f.refreshWorkspace.mockResolvedValue({ projectId: "source-project", name: "Fix the card title" });
    f.rename.mockResolvedValue({ ok: false, error: "Rename failed" });
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toEqual({ state: "error", error: "Rename failed" });
    expect(f.setTitle).not.toHaveBeenCalled();
  });

  it.each(["Fix the card title", "", null])("starts without waiting for an assistant reply (%j)", async (title) => {
    const f = await first();
    (f.original.agent as { title: string | null }).title = title;
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
    expect(f.run.mock.calls[0]![0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages: [{ role: "user_message", text: FIRST_PROMPT }] })}`);
  });

  it("uses at most 1000 characters of only the first message despite steer and replies", async () => {
    const text = FIRST_PROMPT + "x".repeat(3000);
    const f = await first([
      { turnId: "t1", item: { type: "user_message", text } },
      { turnId: "t1", item: { type: "assistant_message", text: "PRIVATE_PROGRESS" } },
      { turnId: "t1", item: { type: "user_message", text: "PRIVATE_STEER" } },
      { turnId: "t1", item: { type: "assistant_message", text: "PRIVATE_FINAL" } },
    ]);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.run.mock.calls[0]![0]).toBe(`${f.values.prompt}\n\n${JSON.stringify({ messages: [{ role: "user_message", text: text.slice(0, 1000) }] })}`);
    expect(f.timeline).toHaveBeenCalledTimes(1);
  });

  it.each(["t2", null])("skips a later or unidentified turn (%j)", async (turnId) => {
    const f = await first();
    expect(await f.started(turnId)).toBe(false);
    expect(f.workspace).not.toHaveBeenCalled();
  });

  it.each([{ entries: [] }, { entries: [{ turnId: undefined, item: { type: "user_message", text: FIRST_PROMPT } }] }])("skips missing prompt identity without consuming the attempt", async ({ entries }) => {
    const f = await first(entries);
    expect(await f.started()).toBe(false);
    f.timeline.mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null,
      entries: [{ turnId: "t1", seqStart: 1, item: { type: "user_message", text: FIRST_PROMPT } }] } as never);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
  });

  it("waits briefly when turn-start fires before the first prompt lands in the timeline", async () => {
    const f = await first([]);
    f.timeline
      .mockResolvedValueOnce({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null, entries: [] } as never)
      .mockResolvedValueOnce({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null, entries: [] } as never)
      .mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null,
        entries: [{ turnId: "t1", seqStart: 1, item: { type: "user_message", text: FIRST_PROMPT } }] } as never);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.timeline).toHaveBeenCalledTimes(3);
    expect(f.delay).toHaveBeenCalledWith(250);
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
  });

  it("re-checks the title after waiting for the first prompt so manual renames win", async () => {
    const f = await first([]);
    f.timeline
      .mockResolvedValueOnce({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null, entries: [] } as never)
      .mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null,
        entries: [{ turnId: "t1", seqStart: 1, item: { type: "user_message", text: FIRST_PROMPT } }] } as never);
    f.delay.mockImplementationOnce(async () => { f.original.agent.title = "Named while waiting"; });
    expect(await f.started()).toBe(false);
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("does not poll when a first prompt already exists for a different turn", async () => {
    const f = await first([{ turnId: "t1", item: { type: "user_message", text: FIRST_PROMPT } }]);
    expect(await f.started("t2")).toBe(false);
    expect(f.timeline).toHaveBeenCalledTimes(1);
    expect(f.delay).not.toHaveBeenCalled();
  });

  it("stops after 20 poll attempts when the first prompt never lands and does not re-poll on later turns", async () => {
    const f = await first([]);
    expect(await f.started()).toBe(false);
    expect(f.delay).toHaveBeenCalledTimes(20);
    expect(f.timeline).toHaveBeenCalledTimes(21);
    expect(await f.started("t2")).toBe(false);
    expect(f.delay).toHaveBeenCalledTimes(20);
    expect(f.timeline).toHaveBeenCalledTimes(22);
    expect(f.workspace).not.toHaveBeenCalled();
  });
  it("survives transient timeline read errors while polling for the first prompt", async () => {
    const f = await first([]);
    f.timeline
      .mockRejectedValueOnce(new Error("transient read failure"))
      .mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null,
        entries: [{ turnId: "t1", seqStart: 1, item: { type: "user_message", text: FIRST_PROMPT } }] } as never);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.delay).toHaveBeenNthCalledWith(1, 250);
    expect(f.delay).toHaveBeenNthCalledWith(2, 1000);
    expect(f.rename).toHaveBeenCalledExactlyOnceWith("source", "Updated 中文 title");
  });

  it("re-checks afterFirstReply after waiting for the first prompt", async () => {
    const f = await first([]);
    f.timeline
      .mockResolvedValueOnce({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null, entries: [] } as never)
      .mockResolvedValue({ error: null, hasOlder: false, hasNewer: false, endCursor: null, startCursor: null,
        entries: [{ turnId: "t1", seqStart: 1, item: { type: "user_message", text: FIRST_PROMPT } }] } as never);
    f.delay.mockImplementationOnce(async () => { f.values.afterFirstReply = false; });
    expect(await f.started()).toBe(false);
    expect(f.workspace).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("pages forward to the first user message", async () => {
    const f = await first();
    f.timeline.mockResolvedValueOnce({ error: null, hasOlder: false, hasNewer: true, startCursor: { epoch: "timeline", seq: 1 }, endCursor: { epoch: "timeline", seq: 12 },
      entries: [{ seqStart: 1, item: { type: "tool_call", text: "PRIVATE_TOOL_OUTPUT" } }] } as never);
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(f.timeline).toHaveBeenLastCalledWith({ direction: "after", projection: "projected", limit: 12, cursor: { epoch: "timeline", seq: 12 } });
  });

  it("preserves explicit names and names changed before generation", async () => {
    const f = await first();
    f.original.agent.title = "Release checklist";
    expect(await f.started()).toBe(false);
    f.original.agent.title = "Fix the card title";
    expect(await f.started()).toBe(true);
    f.original.agent.title = "Named by hand";
    expect(await f.settle()).toMatchObject({ state: "error", error: expect.stringContaining("title changed") });
    expect(f.rename).not.toHaveBeenCalled();
  });

  it("excludes helpers and hosts that cannot rename", async () => {
    const f = await first();
    expect(await f.started("t1", f.directory)).toBe(false);
    expect(f.read).not.toHaveBeenCalled();
    f.canRename.mockReturnValue(false);
    expect(await f.started()).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
    f.canRename.mockReturnValue(true);
    (f.original.agent as { labels?: Record<string, string> }).labels = { "better-paseo.purpose": "title-generation" };
    expect(await f.started()).toBe(false);
    expect(f.timeline).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent starts and later replacement turns", async () => {
    const f = await first();
    expect(await Promise.all([f.started(), f.started()])).toEqual([true, false]);
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(await f.started()).toBe(false);
    expect(await f.started("t2")).toBe(false);
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it("does not automatically retry a failed title job", async () => {
    const f = await first();
    f.run.mockResolvedValueOnce({ status: "error", lastMessage: "", error: "Provider failed" });
    expect(await f.started()).toBe(true);
    expect(await f.settle()).toEqual({ state: "error", error: "Provider failed" });
    expect(await f.started()).toBe(false);
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it("shares the running job with the menu", async () => {
    const f = await first();
    let finish!: () => void;
    f.run.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ status: "idle", lastMessage: "Menu title", error: null }); }));
    expect(await f.started()).toBe(true);
    expect(f.start()).toMatchObject({ state: "running" });
    await expect.poll(() => f.run.mock.calls.length).toBe(1);
    finish();
    expect(await f.settle()).toEqual({ state: "done", title: "Menu title", previousTitle: "Fix the card title" });
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it("registers only a turn-start hook and returns before title generation", async () => {
    const addHook = vi.fn();
    registerTitleGeneration({ registerSettings: vi.fn(() => ({ read: async () => ({ status: "ready", revision: "1", values: titleGenerationSettingsSchema.parse({}) }) })), handle: vi.fn(), addHook } as unknown as Parameters<typeof registerTitleGeneration>[0], vi.fn(), () => true, vi.fn());
    expect(addHook.mock.calls.map(([name]) => name)).toEqual(["agent.turn.before"]);
    await expect(addHook.mock.calls[0]![1]({ agent: { id: "a", cwd: "/x", provider: "codex" }, turnId: "t1" }, { paseo: {} })).resolves.toBeUndefined();
  });
});

describe("title helper restrictions", () => {
  const claudeModes = [
    { id: "plan", label: "Plan Mode", colorTier: "planning" },
    { id: "default", label: "Always Ask", colorTier: "safe" },
    { id: "bypassPermissions", label: "Bypass", colorTier: "dangerous" },
  ];
  const helperConfig = (f: Awaited<ReturnType<typeof fixture>>) =>
    (f.create.mock.calls[0] as unknown as [{ config: Record<string, unknown> }])[0].config;

  it("starts a Claude title helper in plan mode with tools denied and a sandbox", async () => {
    const f = await fixture();
    f.snapshot.mockResolvedValue({ entries: [{ provider: "claude", enabled: true, status: "ready", modes: claudeModes }] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(helperConfig(f)).toMatchObject({ modeId: "plan", options: { disallowedTools: expect.arrayContaining(["Bash"]), sandbox: { enabled: true } } });
    expect(f.listModes).not.toHaveBeenCalled();
  });

  it("starts a custom Codex title helper in the read-only sandbox", async () => {
    const f = await fixture();
    Object.assign(f.values, { provider: "codex", model: "gpt-5.5" });
    f.listModes.mockResolvedValue({ error: null, modes: [
      { id: "auto", label: "Default Permissions", colorTier: "moderate" },
      { id: "auto-review", label: "Auto-review", colorTier: "moderate" },
      { id: "full-access", label: "Full Access", colorTier: "dangerous" },
    ] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(helperConfig(f)).toMatchObject({ modeId: "auto", options: { sandbox_mode: "read-only", approval_policy: "never", web_search: "disabled" } });
    expect(f.listModes).toHaveBeenCalledExactlyOnceWith("codex");
  });

  it("leaves a title helper that follows the card's agent unrestricted, Pi included", async () => {
    const f = await fixture();
    f.values.customModel = false;
    f.original.agent.provider = "pi";
    f.snapshot.mockResolvedValue({ entries: [{ provider: "pi", enabled: true, status: "ready", modes: [] }] });
    f.start();
    expect(await f.settle()).toMatchObject({ state: "done" });
    expect(helperConfig(f)).not.toHaveProperty("modeId");
    expect(helperConfig(f)).not.toHaveProperty("options");
    expect(f.listModes).not.toHaveBeenCalled();
  });

  it("refuses a custom Pi model before reading the conversation or creating a helper", async () => {
    const f = await fixture();
    Object.assign(f.values, { provider: "pi", model: "pi-model" });
    f.snapshot.mockResolvedValue({ entries: [{ provider: "pi", enabled: true, status: "ready", modes: [] }] });
    f.start();
    expect(await f.settle()).toEqual({ state: "error", error: "Task operation unavailable (provider_unrestricted): pi" });
    expect(f.timeline).not.toHaveBeenCalled();
    expect(f.workspace).not.toHaveBeenCalled();
  });
});
