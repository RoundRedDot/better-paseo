import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TITLE_HELPER_LABEL } from "../../shared/title-generation";
import { TRANSLATION_HELPER_LABEL } from "../../shared/timeline-translation";
import { pluginDataDir } from "../../server/plugin-data";
import {
  ensureTurnRef,
  extractTrailingRef,
  isTurnRefExempt,
  lastPrimaryReplyText,
  resolveTurnRefsDir,
  turnRefPrefix,
} from "../../server/turn-refs";

const completed = { kind: "completed" } as const;
const reply = (text: string) => ({ type: "assistant_message", text });
const ok = [reply("All done.")];

describe("isTurnRefExempt", () => {
  const plain = { provider: "claude", title: "Fix the build", background: false, parentAgentId: null, labels: {} };

  it("gives an ordinary finished reply a reference", () => {
    expect(isTurnRefExempt(plain, completed, ok)).toBe(false);
    // A trailing tool call or plugin card does not hide the reply before it.
    expect(isTurnRefExempt(plain, completed, [reply("Done."), { type: "tool_call" }, { type: "plugin" }])).toBe(false);
  });

  it.each([
    ["a background agent", { background: true }],
    ["a child agent", { parentAgentId: "agent-parent" }],
    ["a subagent label", { labels: { "paseo.parent-agent-id": "agent-parent" } }],
    ["a Herald role", { labels: { "herald.role": "summary" } }],
    ["any Herald label", { labels: { "herald.card": "1" } }],
    ["a Herald label in other case", { labels: { "Herald.Role": "x" } }],
    ["the title helper label", { labels: { [TITLE_HELPER_LABEL]: "title" } }],
    ["the translation helper label", { labels: { [TRANSLATION_HELPER_LABEL]: "translate" } }],
    ["any plugin-owned label", { labels: { "better-paseo.other": "x" } }],
    ["the Herald summary title", { title: "Herald summary" }],
    ["the title generator title", { title: " Title generator " }],
    ["the title generation title", { title: "Title generation" }],
    ["the translator title", { title: "Timeline translator" }],
    ["the translation title", { title: "Timeline translation" }],
  ])("never numbers %s", (_name, patch) => {
    expect(isTurnRefExempt({ ...plain, ...patch }, completed, ok)).toBe(true);
  });

  it("never numbers errored, empty or reply-less turns", () => {
    expect(isTurnRefExempt(plain, { kind: "failed", error: { message: "boom" } }, ok)).toBe(true);
    expect(isTurnRefExempt(plain, { kind: "canceled", reason: "x" } as never, [])).toBe(true);
    const limit = "You've hit your session limit · resets 5:20pm";
    expect(isTurnRefExempt(plain, completed, [reply(limit)])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [reply("[System Error] Provider exited")])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [reply("   \n")])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [reply(".")])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [reply("<paseo-system>job done</paseo-system>")])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [{ type: "tool_call" }, { type: "plugin", text: "herald-summary" }])).toBe(true);
    expect(isTurnRefExempt(plain, completed, [{ type: "herald-summary", text: "A summary" }])).toBe(true);
  });

  it("is exempt when the turn's last reply is blank, a placeholder or an error, whatever came before", () => {
    const quota = "Individual quota reached. Please upgrade your subscription to increase your limits.";
    const codex = { ...plain, provider: "codex" };
    expect(isTurnRefExempt(codex, completed, [reply("Working on it."), { type: "tool_call" }, reply(quota)])).toBe(true);
    expect(isTurnRefExempt(codex, completed, [reply("Working on it."), reply("[System Error] boom")])).toBe(true);
    expect(isTurnRefExempt(codex, completed, [reply("Narration"), { type: "tool_call" }, reply(".")])).toBe(true);
    expect(isTurnRefExempt(codex, completed, [reply("Narration"), reply("  ")])).toBe(true);
    expect(isTurnRefExempt(codex, completed, [reply("Narration"), reply("Final answer."), { type: "plugin" }])).toBe(false);
  });

  it("reads the last reply that carries words", () => {
    expect(lastPrimaryReplyText([reply("First"), reply("."), { type: "tool_call" }])).toBe("First");
    expect(lastPrimaryReplyText([reply(" ")])).toBeUndefined();
  });
});

describe("turnRefPrefix", () => {
  it("names the known providers and sanitizes the rest", () => {
    expect(turnRefPrefix("claude")).toBe("CLAUDE");
    expect(turnRefPrefix("antigravity")).toBe("ANTIGRAVITY");
    expect(turnRefPrefix("pi")).toBe("PI");
    expect(turnRefPrefix("muse")).toBe("MUSE");
    expect(turnRefPrefix("my-provider.v2")).toBe("MY_PROVIDER_V2");
    expect(turnRefPrefix("")).toBe("AGENT");
    expect(turnRefPrefix("x".repeat(60))).toMatch(/^X{32}$/);
    expect(turnRefPrefix("é√")).toMatch(/^[A-Z0-9_]{1,32}$/);
  });
});

describe("extractTrailingRef", () => {
  it("finds a Ref line that ends the text, past trailing blank lines", () => {
    expect(extractTrailingRef("Done.\n\nRef: CLAUDE-1a\n\n  \n")).toEqual({ full: "CLAUDE-1a", prefix: "CLAUDE", id: "1a" });
    expect(extractTrailingRef("Ref:CODEX-z")).toEqual({ full: "CODEX-z", prefix: "CODEX", id: "z" });
  });

  it("ignores a Ref that is not last or not well formed", () => {
    expect(extractTrailingRef("Ref: CLAUDE-1a\nthen more")).toBeNull();
    expect(extractTrailingRef("Ref: claude-1a")).toBeNull();
    expect(extractTrailingRef("Ref: CLAUDE-1A")).toBeNull();
    expect(extractTrailingRef("Ref: CLAUDE-" + "a".repeat(14))).toBeNull();
    expect(extractTrailingRef("see Ref: CLAUDE-1a")).toBeNull();
    expect(extractTrailingRef("")).toBeNull();
  });
});

describe("resolveTurnRefsDir", () => {
  it("defaults to the plugin's data folder and expands a leading ~/", () => {
    expect(resolveTurnRefsDir()).toBe(join(pluginDataDir(), "turn-refs"));
    expect(resolveTurnRefsDir("  ")).toBe(join(pluginDataDir(), "turn-refs"));
    expect(resolveTurnRefsDir("~/refs")).toBe(join(homedir(), "refs"));
    expect(resolveTurnRefsDir("/var/refs")).toBe("/var/refs");
  });

  it("rejects NUL bytes and relative folders", () => {
    expect(() => resolveTurnRefsDir("/tmp/a\0b")).toThrow(/NUL/);
    expect(() => resolveTurnRefsDir("relative/dir")).toThrow(/absolute/);
  });
});

describe("ensureTurnRef", () => {
  let base = "";
  let refsDir = "";
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "turn-refs-"));
    refsDir = join(base, "refs");
  });
  afterEach(async () => { await rm(base, { recursive: true, force: true }); });

  const input = (turnId: string, extra: Partial<Parameters<typeof ensureTurnRef>[0]> = {}) => ({
    refsDir, provider: "claude", agentId: "agent-a", turnId, assistantText: "Done.", existingAgentRefs: [], ...extra,
  });
  const rows = async () => (await readFile(join(refsDir, "issued.log"), "utf8")).split("\n").filter(Boolean).map((line) => line.split("\t"));
  const count = async () => (await readFile(join(refsDir, "GLOBAL.count"), "utf8")).trim();

  it("mints the next base-36 number, writing the counter and a five-column log row", async () => {
    expect(await ensureTurnRef(input("t1"))).toBe("CLAUDE-1");
    expect(await ensureTurnRef(input("t2", { provider: "codex" }))).toBe("CODEX-2");
    expect(await count()).toBe("2");
    const [first] = await rows();
    expect(first).toHaveLength(5);
    // Column 0 is the bare base-36 id; the prefix has its own column.
    expect(first!.slice(0, 2)).toEqual(["1", "CLAUDE"]);
    expect((await rows())[1]!.slice(0, 2)).toEqual(["2", "CODEX"]);
    expect(first![2]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(first!.slice(3)).toEqual(["agent-a", "t1"]);
    expect((await stat(refsDir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(refsDir, "issued.log"))).mode & 0o777).toBe(0o600);
  });

  it("counts in base 36", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "34\n");
    expect(await ensureTurnRef(input("t1"))).toBe("CLAUDE-z");
    expect(await ensureTurnRef(input("t2"))).toBe("CLAUDE-10");
  });

  it("answers the same agent and turn with the same reference, without a new number", async () => {
    const first = await ensureTurnRef(input("t1"));
    expect(await ensureTurnRef(input("t1"))).toBe(first);
    expect(await ensureTurnRef(input("t1", { assistantText: "Different\n\nRef: CLAUDE-99" }))).toBe(first);
    expect(await count()).toBe("1");
    expect(await rows()).toHaveLength(1);
  });

  it("adopts a genuine reference the reply ends with and binds it, without moving the counter", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "5\n");
    await writeFile(join(refsDir, "issued.log"), "CLAUDE-3\tCLAUDE\t2026-01-01T00:00:00+00:00\t\n");
    const text = "Done.\n\nRef: CLAUDE-3\n";
    expect(await ensureTurnRef(input("t1", { assistantText: text }))).toBe("CLAUDE-3");
    expect(await count()).toBe("5");
    const logged = await rows();
    expect(logged).toHaveLength(2);
    expect([logged[1]![0], logged[1]![1], logged[1]![3], logged[1]![4]]).toEqual(["3", "CLAUDE", "agent-a", "t1"]);
    // Bound now: another turn, or another agent, with nothing recorded locally cannot take it again.
    expect(await ensureTurnRef(input("t2", { assistantText: text }))).toBe("CLAUDE-6");
    expect(await ensureTurnRef(input("t3", { agentId: "agent-b", assistantText: text }))).toBe("CLAUDE-7");
    // The turn it was bound to still gets it back, with no further row.
    expect(await ensureTurnRef(input("t1", { assistantText: text }))).toBe("CLAUDE-3");
    expect(await rows()).toHaveLength(4);
  });

  it("starts above the ids the log holds when the counter is empty", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "");
    await writeFile(join(refsDir, "issued.log"), "z\tCODEX\t2026-01-01T00:00:00+00:00\tother\tx\n");
    expect(await ensureTurnRef(input("t1"))).toBe("CLAUDE-10");
    expect(await count()).toBe("36");
  });

  it("adopts a reference already bound to this agent", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "4\n");
    await writeFile(join(refsDir, "issued.log"), "CLAUDE-4\tCLAUDE\t2026-01-01T00:00:00+00:00\tagent-a\n");
    expect(await ensureTurnRef(input("t9", { assistantText: "Ref: CLAUDE-4" }))).toBe("CLAUDE-4");
    expect(await count()).toBe("4");
  });

  it.each([
    ["never issued", "Ref: CLAUDE-7", ""],
    ["issued for another prefix", "Ref: CLAUDE-3", "CODEX-3\tCODEX\t2026-01-01T00:00:00+00:00\t\n"],
    ["bound to another agent", "Ref: CLAUDE-3", "CLAUDE-3\tCLAUDE\t2026-01-01T00:00:00+00:00\tagent-b\n"],
    ["bound to another turn", "Ref: CLAUDE-3", "CLAUDE-3\tCLAUDE\t2026-01-01T00:00:00+00:00\tagent-a\tother-turn\n"],
  ])("mints instead of adopting a reference that was %s", async (_name, text, seed) => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "10\n");
    await writeFile(join(refsDir, "issued.log"), seed);
    expect(await ensureTurnRef(input("t1", { assistantText: `Done.\n\n${text}` }))).toBe("CLAUDE-b");
    expect(await count()).toBe("11");
  });

  it("mints instead of adopting a wrong-prefix reference", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "issued.log"), "CODEX-1\tCODEX\t2026-01-01T00:00:00+00:00\t\n");
    // Ids are global across prefixes: 1 is taken, so the next is 2.
    expect(await ensureTurnRef(input("t1", { assistantText: "Ref: CODEX-1" }))).toBe("CLAUDE-2");
  });

  it("mints instead of reusing a reference an earlier turn of this agent already shows", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "3\n");
    await writeFile(join(refsDir, "issued.log"), "CLAUDE-3\tCLAUDE\t2026-01-01T00:00:00+00:00\tagent-a\tt0\n");
    expect(await ensureTurnRef(input("t1", { assistantText: "Ref: CLAUDE-3", existingAgentRefs: ["CLAUDE-3"] }))).toBe("CLAUDE-4");
  });

  it("skips numbers the log already holds and accepts four-column rows", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "1\n");
    await writeFile(join(refsDir, "issued.log"), "CLAUDE-2\tCLAUDE\tts\tx\nCLAUDE-3\tCLAUDE\tts\ty\n\n");
    expect(await ensureTurnRef(input("t1"))).toBe("CLAUDE-4");
  });

  it("refuses a counter it cannot read instead of starting again from zero", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "not a number");
    await expect(ensureTurnRef(input("t1"))).rejects.toThrow(/GLOBAL\.count/);
    expect(await readFile(join(refsDir, "GLOBAL.count"), "utf8")).toBe("not a number");
  });

  it("never hands out the same number twice across parallel callers", async () => {
    const refs = await Promise.all(Array.from({ length: 12 }, (_, index) => ensureTurnRef(input(`t${index}`, { agentId: `agent-${index % 3}` }))));
    expect(new Set(refs).size).toBe(12);
    expect(await count()).toBe("12");
    expect(await rows()).toHaveLength(12);
  });

  it("refuses a symlinked counter, log or lock", async () => {
    const target = join(base, "elsewhere");
    await writeFile(target, "5\n");
    for (const name of ["GLOBAL.count", "issued.log", ".lock"]) {
      const dir = join(base, `refs-${name}`);
      await mkdir(dir, { recursive: true });
      await symlink(target, join(dir, name));
      await expect(ensureTurnRef(input("t1", { refsDir: dir }))).rejects.toThrow();
    }
    expect(await readFile(target, "utf8")).toBe("5\n");
  });

  it("adopts from, and skips ids in, a log written by another tool with bare column 0", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "9\n");
    const external = "9\tCODEX\t2026-01-01T00:00:00+00:00\tother\na\tCLAUDE\t2026-01-01T00:00:00+00:00\t\n";
    await writeFile(join(refsDir, "issued.log"), external);
    // A bare-id row issued unbound is adopted as is: no new row, no counter bump.
    expect(await ensureTurnRef(input("t1", { assistantText: "Done.\n\nRef: CLAUDE-a" }))).toBe("CLAUDE-a");
    const afterAdopt = (await readFile(join(refsDir, "issued.log"), "utf8")).split("\n").filter(Boolean);
    expect(afterAdopt).toHaveLength(3);
    expect(afterAdopt.slice(0, 2).join("\n") + "\n").toBe(external);
    expect(afterAdopt[2]!.split("\t").filter((_, index) => index !== 2)).toEqual(["a", "CLAUDE", "agent-a", "t1"]);
    expect(await count()).toBe("9");
    // The same id under another prefix is not this prefix's to adopt.
    expect(await ensureTurnRef(input("t2", { assistantText: "Ref: CLAUDE-9" }))).toBe("CLAUDE-b");
    // Both rows' ids are skipped for every prefix: 10 is "a", which another row holds.
    expect(await ensureTurnRef(input("t3", { provider: "codex" }))).toBe("CODEX-c");
    expect((await rows()).map((row) => row[0])).toEqual(["9", "a", "a", "b", "c"]);
  });

  it("reads the counter after winning the lock, not before", async () => {
    await mkdir(refsDir, { recursive: true });
    await writeFile(join(refsDir, "GLOBAL.count"), "5\n");
    const holder = spawn("python3", ["-I", "-c",
      "import fcntl,os,sys\nfd=os.open(sys.argv[1],os.O_RDWR|os.O_CREAT)\nfcntl.flock(fd,fcntl.LOCK_EX)\nprint('locked',flush=True)\nsys.stdin.readline()",
      join(refsDir, ".lock")], { stdio: ["pipe", "pipe", "inherit"] });
    try {
      await new Promise<void>((resolve) => holder.stdout.once("data", () => resolve()));
      const pending = ensureTurnRef(input("t1"));
      await new Promise((resolve) => setTimeout(resolve, 300));
      // Another writer replaces the counter's file while this caller waits.
      await writeFile(join(refsDir, "GLOBAL.count.tmp"), "50\n");
      await rename(join(refsDir, "GLOBAL.count.tmp"), join(refsDir, "GLOBAL.count"));
      holder.stdin.write("\n");
      expect(await pending).toBe("CLAUDE-1f");
      expect(await count()).toBe("51");
    } finally { holder.kill(); }
  });

  it("refuses ids that would break the tab-separated log", async () => {
    await expect(ensureTurnRef(input("bad\tturn"))).rejects.toThrow();
    await expect(ensureTurnRef(input("t1", { agentId: "a\nb" }))).rejects.toThrow();
  });
});
