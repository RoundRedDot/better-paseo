import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { build } from "esbuild";
import { TASKS_CHUNK } from "../../server/tasks-chunk";

// The install-time build (`scripts/build-client.mjs`): the bundle without the
// Tasks board, the board as a chunk, and no module in both.

const root = path.resolve(__dirname, "../..");

describe("install build", () => {
  it("bundles the server highlighter without runtime package dependencies", async () => {
    const { buildHighlightDependencies } = await import("../../scripts/build-client.mjs");
    const highlight = await buildHighlightDependencies(root, ["node_modules/remend/dist/index.js"]);
    expect(highlight.notices).toContain("@shikijs/core@");
    expect(highlight.notices).toContain("remend@");
    const result = await build({
      absWorkingDir: root, entryPoints: ["index.server.ts"], bundle: true,
      platform: "node", format: "cjs", write: false, metafile: true,
      external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"],
      plugins: [{ name: "installed-highlight", setup(b) {
        b.onLoad({ filter: /highlight-dependencies\.ts$/ }, () => ({ contents: highlight.code, loader: "js" }));
      } }],
    });
    expect(Object.keys(result.metafile.inputs).filter((input) => input.includes("node_modules/"))).toEqual([]);
    const { buildEngine } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(highlight.code).toString("base64")}`);
    const engine = await buildEngine();
    expect(engine.loaded.has("typescript")).toBe(true);
    const output = engine.highlighter.codeToTokens("const x = 1", { lang: "typescript", theme: "github-dark-default" });
    expect(output.tokens.flat().some((token: { color?: string }) => token.color)).toBe(true);
  });
  it("leaves no build in the checkout: index.client.ts would shadow the source, and the server chunk stays null", () => {
    expect(existsSync(path.join(root, "index.client.ts"))).toBe(false);
    expect(TASKS_CHUNK).toBeNull();
  });

  it("refuses to write an entry into a checkout", () => {
    const run = spawnSync(process.execPath, [path.join(root, "scripts/build-client.mjs"), "--install"], { cwd: root, encoding: "utf8" });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("is not a Paseo install");
    expect(existsSync(path.join(root, "index.client.ts"))).toBe(false);
  });

  it("runs as the manifest's last build step", () => {
    const manifest = JSON.parse(readFileSync(path.join(root, "paseo-plugin.json"), "utf8")) as { build: string[][] };
    expect(manifest.build.at(-1)).toEqual(["node", "scripts/build-client.mjs", "--install"]);
  });

  it("splits the Tasks board off, shares every module both sides need, and copies none", async () => {
    const { buildClient, clientEntry, chunkModule } = await import("../../scripts/build-client.mjs");
    const built = await buildClient();
    for (const file of [
      "client/tasks/board/board-screen.tsx",
      "client/tasks/data/index.ts",
      "client/tasks/cards/task-card.tsx",
      // Better Paseo's settings page and its text ride in the chunk too.
      "client/settings-page.tsx",
      "client/settings-preview.tsx",
      "client/i18n/settings-page-strings.ts",
    ]) {
      expect(built.mainInputs.has(file)).toBe(false);
      expect(built.chunkInputs.has(file)).toBe(true);
    }
    expect([...built.chunkInputs].filter((file) => built.mainInputs.has(file))).toEqual([]);
    // The stores both sides read are the bundle's.
    for (const file of ["client/tasks/board/enabled.ts", "client/tasks/board/params.ts", "client/tasks/board/carry.ts", "client/tasks/i18n.ts"]) {
      expect(built.shared.has(file)).toBe(true);
    }
    expect(built.main).toContain(JSON.stringify(built.chunkId));
    // The registry holds every name the chunk reads off a shared module: a missing one would be undefined at runtime.
    const missing: string[] = [];
    const requiredFiles = new Set<string>();
    // Read property accesses as code: a minified alias such as `zh` can also
    // occur inside a URL string (`README-zh.md`).
    const accesses = new Map<string, Set<string>>();
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        const names = accesses.get(node.expression.text) ?? new Set<string>();
        names.add(node.name.text);
        accesses.set(node.expression.text, names);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile("chunk.js", built.chunk, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS));
    for (const [, local, file] of built.chunk.matchAll(/([\w$]+)=(?:[\w$]+\()?require\("bc-shared:([^"]+)"\)/g)) {
      requiredFiles.add(file!);
      const names = built.shared.get(file!);
      if (!names) missing.push(`${file}: not shared`);
      if (!names || names === "*") continue;
      for (const name of accesses.get(local!) ?? []) if (!names.has(name)) missing.push(`${file}: ${name}`);
    }
    expect([...requiredFiles].sort()).toEqual([...built.shared.keys()].sort());
    expect(missing).toEqual([]);
    // No interop getter made in a loop: Hermes would give each the last export (build-client.mjs).
    for (const code of [built.main, built.chunk]) expect(code).not.toMatch(/\{get:\(\)=>[\w$]+\[[\w$]+\],enumerable:/);
    // Only the host's modules and the shared ones are required.
    const required = new Set([...built.chunk.matchAll(/require\("([^"]+)"\)/g)].map((match) => match[1]!));
    for (const id of required) expect(id.startsWith("bc-shared:") || /^(react|react-native|zod|@tanstack\/react-query|@getpaseo\/plugin)/.test(id)).toBe(true);
    // ASCII only: Hermes keeps a one-byte string only then (check-hermes.mjs).
    const entry = clientEntry(built.main);
    expect(/^[\x00-\x7f]*$/.test(entry)).toBe(true);
    expect(/^[\x00-\x7f]*$/.test(chunkModule(built.chunkId, built.chunk))).toBe(true);
  });
});

describe("shared names", () => {
  it("reads the names an ESM chunk imports from each shared module", async () => {
    const { sharedNames } = await import("../../scripts/build-client.mjs");
    const names = sharedNames([
      'import { a, b as c } from "bc-shared:x.ts";',
      'import def, { d } from "bc-shared:y.ts";',
      'import * as all from "bc-shared:z.ts";',
      'export { e } from "bc-shared:x.ts";',
      'export * from "bc-shared:w.ts";',
      'import "bc-shared:v.ts";',
      'import { "quoted" as q } from "bc-shared:u.ts";',
    ].join("\n"));
    expect(names.get("x.ts")).toEqual(new Set(["a", "b", "e"]));
    expect(names.get("y.ts")).toEqual(new Set(["d", "default"]));
    expect(names.get("z.ts")).toBe("*");
    expect(names.get("w.ts")).toBe("*");
    expect(names.get("v.ts")).toEqual(new Set());
    expect(names.get("u.ts")).toEqual(new Set(["quoted"]));
  });
});
