import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Paths whose `stat` waits until the test lets it go. */
const held = new Map<string, Promise<void>>();

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    stat: async (...args: Parameters<typeof actual.stat>) => {
      const gate = [...held.entries()].find(([part]) => String(args[0]).includes(part))?.[1];
      if (gate) await gate;
      return actual.stat(...args);
    },
  };
});

const { claudeProjectName, createSessionTokenReader } = await import("../../server/tasks/session-tokens");

const SLOW = "3f559794-3913-4502-b5b8-5a6ffb165dcb";
const FAST = "8a1c2d3e-4f50-4612-a7b8-9c0d1e2f3a4b";
const line = (id: string, tokens: number) => `${JSON.stringify({ type: "assistant", message: { id, usage: { input_tokens: tokens, output_tokens: tokens } } })}\n`;

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-session-tokens-parallel-"));
});

afterEach(async () => {
  held.clear();
  await rm(dir, { recursive: true, force: true });
});

describe("session token reads of different sessions", () => {
  it("lets one session's read finish while another's is held up", async () => {
    const project = join(dir, "claude", "projects", claudeProjectName("/Users/dev/app"));
    await mkdir(project, { recursive: true });
    await writeFile(join(project, `${SLOW}.jsonl`), line("s1", 5));
    await writeFile(join(project, `${FAST}.jsonl`), line("f1", 7));
    let release!: () => void;
    held.set(SLOW, new Promise<void>((resolve) => { release = resolve; }));
    const reader = createSessionTokenReader({ claudeDir: join(dir, "claude"), codexDir: join(dir, "codex") });
    const agent = (sessionId: string) => ({ provider: "claude", cwd: "/Users/dev/app", createdAt: "2026-10-22T13:00:00Z", persistence: { sessionId } });
    let slowDone = false;
    const slow = reader.read(agent(SLOW)).then((tokens) => { slowDone = true; return tokens; });
    await expect(reader.read(agent(FAST))).resolves.toEqual({ total: 14, cached: 0 });
    expect(slowDone).toBe(false);
    release();
    await expect(slow).resolves.toEqual({ total: 10, cached: 0 });
  });
});
