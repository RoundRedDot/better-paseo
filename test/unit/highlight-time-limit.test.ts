import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { HighlightLine } from "../../shared/highlight-rpc";

// Shiki stops a line that runs past its time limit and colours the rest of it
// as the last token, without saying so. A cold daemon compiles each grammar's
// patterns on first use, so its first block can run past the limit; that
// partial result must not be what the cache keeps (`index.server.ts`).

const root = path.resolve(__dirname, "../..");

interface Probe { clock: number; costs: number[]; limits: unknown[] }
type Handler = (input: { code: string; language?: string; filename?: string; diffBodyCode?: string; dark: boolean }) => Promise<{ lines: HighlightLine[]; diffLines?: HighlightLine[]; language: string | null }>;

let handler: Handler;
// The server reads its update-check cache from PASEO_HOME on registration and, when
// one is there, connects to that home's daemon. Run it in an empty home so the test
// never reads the machine's real plugin data or dials its daemon.
const savedHome = process.env.PASEO_HOME;
let home: string | undefined;

/** Runs the bundled server's `contribute` against a bare host and returns its highlight handler. */
function loadServer(code: string): Handler {
  const module = { exports: {} as { default?: (server: unknown) => void } };
  new Function("require", "module", "exports", code)(createRequire(path.join(root, "package.json")), module, module.exports);
  const handlers = new Map<string, unknown>();
  module.exports.default!({
    registerSettings: () => ({ read: async () => ({ status: "invalid", revision: "test", error: "test" }), subscribe: () => () => {} }),
    on: () => () => {}, before: () => () => {},
    handle: (contract: { name: string }, fn: unknown) => handlers.set(contract.name, fn),
  });
  const found = handlers.get("highlight.tokens");
  if (!found) throw new Error("Highlight handler was not registered");
  return found as Handler;
}
const probe = (): Probe => (globalThis as unknown as { __limitProbe: Probe }).__limitProbe;

afterAll(() => {
  if (savedHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = savedHome;
  if (home) rmSync(home, { recursive: true, force: true });
});

beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "bp-highlight-limit-"));
  process.env.PASEO_HOME = home;
  (globalThis as unknown as { __limitProbe: Probe }).__limitProbe = { clock: 0, costs: [], limits: [] };
  const realCore = createRequire(path.join(root, "package.json")).resolve("@shikijs/core");
  const result = await build({
    entryPoints: [path.join(root, "index.server.ts")], bundle: true, format: "cjs",
    platform: "node", target: "es2022", write: false,
    external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"],
    plugins: [{ name: "slow-core", setup(b) {
      b.onResolve({ filter: /^@shikijs\/core$/ }, () => ({ path: "slow-core", namespace: "limit" }));
      b.onLoad({ filter: /.*/, namespace: "limit" }, () => ({ resolveDir: root, loader: "js", contents: `
        export * from ${JSON.stringify(realCore)};
        import { createHighlighterCore as create } from ${JSON.stringify(realCore)};
        export async function createHighlighterCore(options) {
          const highlighter = await create(options);
          const tokenize = highlighter.codeToTokens;
          // Each call takes the next scripted cost on the fake clock.
          highlighter.codeToTokens = (code, opts) => {
            const probe = globalThis.__limitProbe;
            probe.limits.push(opts.tokenizeTimeLimit);
            const out = tokenize(code, opts);
            probe.clock += probe.costs.shift() ?? 1;
            return out;
          };
          return highlighter;
        }` }));
    } }],
  });
  // The server reads the time from this fake clock, not the test runner's.
  handler = loadServer(`const performance = { now: () => globalThis.__limitProbe.clock };\n${result.outputFiles[0]!.text}`);
  await handler({ code: "warm", language: "json", dark: true });
}, 60_000);

beforeEach(() => {
  probe().costs = [];
  probe().limits = [];
});

const requestIn = (language: string, code: string) => handler({ code, language, dark: true });
const request = (code: string) => requestIn("typescript", code);

describe("Go highlighting", () => {
  const code = "package main\nfunc main() {}";
  const plain = [[{ text: "package main", color: null }], [{ text: "func main() {}", color: null }]];

  it.each([
    { language: "go", filename: "fallback.ts" },
    { language: "GoLang", filename: "fallback.ts" },
    { filename: "src/main.go" },
    { language: "src/main.go" },
  ])("preserves Go source as plain text for %o", async (input) => {
    expect(await handler({ code, dark: true, ...input })).toMatchObject({ language: null, lines: plain });
    expect(probe().limits).toEqual([]);
  });

  it("keeps the diff grammar while leaving the Go source unhighlighted", async () => {
    const response = await handler({
      code: "+package main", language: "diff", filename: "src/main.go", diffBodyCode: code, dark: true,
    });
    expect(response.language).toBe("diff");
    expect(response.lines.flat().map((token) => token.text).join("")).toBe("+package main");
    expect(response.diffLines).toEqual(plain);
    expect(probe().limits).toEqual([500]);
  });
});

describe("highlight time limit", () => {
  it("keeps Shiki's limit and caches a run that finished inside it", async () => {
    probe().costs = [5];
    const first = await request("const fast = 1;");
    expect(probe().limits).toEqual([500]);
    expect(await request("const fast = 1;")).toEqual(first);
    expect(probe().limits).toHaveLength(1);
  });

  it("runs a cold language's block that may have stopped early again, and caches the run that finished", async () => {
    probe().costs = [600, 5];
    const answer = await requestIn("python", "cold = 1");
    expect(probe().limits).toEqual([500, 500]);
    expect(answer.lines.flat().some((token) => token.color)).toBe(true);
    expect(await requestIn("python", "cold = 1")).toEqual(answer);
    expect(probe().limits).toHaveLength(2);
  });

  it("does not cache a cold block that runs past the limit twice", async () => {
    probe().costs = [600, 700];
    await requestIn("rust", "let slow = 1;");
    expect(probe().limits).toHaveLength(2);
    probe().costs = [5];
    await requestIn("rust", "let slow = 1;");
    expect(probe().limits).toHaveLength(3);
    // The finished run is cached from then on.
    await requestIn("rust", "let slow = 1;");
    expect(probe().limits).toHaveLength(3);
  });

  // #95: a pattern that backtracks runs past the limit on every try, so a
  // second run of a warm language only doubles the time it holds the highlighter.
  it("gives a warm language's slow block one run and does not cache it", async () => {
    probe().costs = [600];
    await request("const slow = 1;");
    expect(probe().limits).toEqual([500]);
    probe().costs = [5];
    await request("const slow = 1;");
    expect(probe().limits).toHaveLength(2);
    await request("const slow = 1;");
    expect(probe().limits).toHaveLength(2);
  });
});
