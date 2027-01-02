import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import ts from "typescript";
import { build } from "esbuild";
import { TASKS_CHUNK } from "../../server/tasks-chunk";
import { createRequire } from "node:module";
import { createHighlightService } from "../../server/highlight-service";
import { HIGHLIGHT_WORKER } from "../../server/highlight-worker-source";
import type { HighlightResponse, HighlightRequest } from "../../server/highlight-service";
import type { ClientBuild } from "../../scripts/build-client.mjs";

// The install-time build (`scripts/build-client.mjs`): the bundle without the
// Tasks board, the board as a chunk, and no module in both; in staging, the
// server's highlighter as one bundle and the license of everything bundled.

const root = path.resolve(__dirname, "../..");

let builtOnce: Promise<ClientBuild> | undefined;
async function clientBuild(): Promise<ClientBuild> {
  const { buildClient } = await import("../../scripts/build-client.mjs");
  builtOnce ??= buildClient();
  return builtOnce;
}

/** One snippet per grammar the highlighter loads (`server/highlight-dependencies.ts`). */
const SAMPLES: Record<string, string> = {
  typescript: "export type A<T> = { a?: T }; const x: number = 1;",
  tsx: "const A = () => <div className='x'>{1}</div>;",
  javascript: "async function f() { await import('x'); return /a+b/g; }",
  jsx: "const a = <A b={1} />;",
  json: '{"a": [1, true, null]}',
  shellscript: 'for f in *.ts; do echo "$f" | grep -c x; done',
  python: "def f(x: int) -> str:\n    return f'{x!r}'",
  diff: "--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b",
  yaml: "a: [1, 2]\nb: |\n  text",
  markdown: "# T\n\n```ts\nconst a = 1\n```\n*x*",
  rust: 'fn main() { let v: Vec<u8> = vec![1]; println!("{v:?}"); }',
  go: 'package main\nfunc main() { fmt.Println("x") }',
  html: "<div class=a><script>let x = 1</script><style>a { color: red }</style></div>",
  css: "@media (x) { a:hover { color: #fff } }",
  sql: "SELECT a, count(*) FROM t WHERE b > 1 GROUP BY a",
  toml: "[a]\nb = 'c'\nd = [1, 2]",
  docker: 'FROM node:20\nRUN npm ci\nCMD ["node"]',
  powershell: "Get-ChildItem | Where-Object { $_.Length -gt 1 }",
};

/** Evaluates a compiled server as Paseo does and returns its `highlight.tokens` handler. */
function installedHighlight(code: string): (input: HighlightRequest) => Promise<HighlightResponse> {
  // Registration reads the update-check cache from PASEO_HOME and, when one is
  // there, dials that home's daemon: register in an empty home instead.
  const saved = process.env.PASEO_HOME;
  const home = mkdtempSync(path.join(tmpdir(), "bp-installed-highlight-"));
  process.env.PASEO_HOME = home;
  try {
    return registerHighlight(code);
  } finally {
    if (saved === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = saved;
    rmSync(home, { recursive: true, force: true });
  }
}

function registerHighlight(code: string): (input: HighlightRequest) => Promise<HighlightResponse> {
  const module = { exports: {} as { default?: (server: unknown) => void } };
  new Function("require", "module", "exports", code)(createRequire(path.join(root, "package.json")), module, module.exports);
  const handlers = new Map<string, unknown>();
  module.exports.default!({
    registerSettings: () => ({ read: async () => ({ status: "invalid", revision: "test", error: "test" }), subscribe: () => () => {} }),
    addHook: () => () => {},
    handle: (contract: { name: string }, fn: unknown) => handlers.set(contract.name, fn),
  });
  return handlers.get("highlight.tokens") as (input: HighlightRequest) => Promise<HighlightResponse>;
}

describe("install build", () => {
  it("bundles the server highlighter in staging: no package left to resolve, the same grammars and tokens, every license", async () => {
    const { installOutputs, coveredFiles } = await import("../../scripts/build-client.mjs");
    const install = await installOutputs(root, { staging: true, built: await clientBuild() });
    expect(install.remove).toContain("node_modules");
    expect([...install.files.keys()].sort()).toEqual(["THIRD-PARTY-NOTICES.txt", "index.client.ts", "server/highlight-dependencies.ts", "server/highlight-worker-source.ts", "server/locale-packs.ts", "server/tasks-chunk.ts"]);
    const highlight = install.highlight!;
    // The client bundle's packages come from the real build inputs, not a list kept here.
    for (const name of ["@shikijs/core@", "@shikijs/langs@", "@shikijs/themes@", "remend@", "tm-grammars@", "tm-themes@"]) {
      expect(highlight.notices).toContain(name);
    }
    const covered = coveredFiles(highlight.notices);
    for (const name of [...highlight.assets.grammars, ...highlight.assets.themes]) expect(covered.has(`${name}.json`)).toBe(true);
    expect(highlight.assets.themes).toEqual(["github-dark-default", "github-light-default"]);
    expect(Object.keys(SAMPLES).sort()).toEqual([...highlight.assets.grammars].sort());

    // Paseo compiles the server with the generated files in place and no node_modules.
    const generated = (file: string) => install.files.get(file)!;
    const result = await build({
      absWorkingDir: root, entryPoints: ["index.server.ts"], bundle: true,
      platform: "node", format: "cjs", write: false, metafile: true,
      external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"],
      plugins: [{ name: "installed-highlight", setup(b) {
        b.onLoad({ filter: /highlight-dependencies\.ts$/ }, () => ({ contents: generated("server/highlight-dependencies.ts"), loader: "ts" }));
        b.onLoad({ filter: /highlight-worker-source\.ts$/ }, () => ({ contents: generated("server/highlight-worker-source.ts"), loader: "ts" }));
      } }],
    });
    expect(Object.keys(result.metafile.inputs).filter((input) => input.includes("node_modules/"))).toEqual([]);
    // Shiki is in the worker only; the server compiles the stub in its place.
    expect(result.outputFiles[0]!.text).toContain("this install highlights in its worker");

    // The installed server answers from its worker exactly as a checkout answers in-process.
    const installed = installedHighlight(result.outputFiles[0]!.text);
    const source = createHighlightService({ workerSource: null });
    for (const [lang, code] of Object.entries(SAMPLES)) {
      for (const dark of [true, false]) {
        const expected = await source.highlight({ code, language: lang, dark });
        expect(expected.language).toBe(lang);
        expect(expected.lines.flat().some((token) => token.color)).toBe(true);
        expect(await installed({ code, language: lang, dark }), `${lang} ${dark ? "dark" : "light"}`).toEqual(expected);
      }
    }
  }, 120_000);

  it("keeps the checkout's highlighter source and node_modules when forced outside staging", async () => {
    const { installOutputs } = await import("../../scripts/build-client.mjs");
    const install = await installOutputs(root, { staging: false, built: await clientBuild() });
    expect([...install.files.keys()].sort()).toEqual(["index.client.ts", "server/locale-packs.ts", "server/tasks-chunk.ts"]);
    expect(install.highlight).toBeNull();
    expect(install.remove).toEqual([]);
  }, 120_000);

  it("keeps the grammar and theme licenses in step with what the highlighter bundles", async () => {
    const { GRAMMAR_NOTICES } = await import("../../scripts/build-client.mjs");
    const { renderGrammarNotices } = await import("../../scripts/highlight-notices.mjs");
    expect(readFileSync(path.join(root, GRAMMAR_NOTICES), "utf8")).toBe(await renderGrammarNotices(root));
  }, 120_000);

  it("keeps or removes every top-level entry of the repository on install, and keeps what Paseo reads", async () => {
    const { INSTALL_KEEP, INSTALL_PRUNE } = await import("../../scripts/build-client.mjs");
    const listed = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
    expect(listed.status).toBe(0);
    const tracked = new Set(listed.stdout.split("\0").filter(Boolean).map((file) => file.split("/")[0]!));
    // A new top-level entry has to be put on one side.
    expect([...tracked].filter((entry) => !INSTALL_KEEP.includes(entry) && !INSTALL_PRUNE.includes(entry))).toEqual([]);
    expect(INSTALL_KEEP.filter((entry) => INSTALL_PRUNE.includes(entry))).toEqual([]);
    // What Paseo reads at runtime, and what the install writes.
    for (const entry of [".git", "paseo-plugin.json", "package.json", "tsconfig.json", "index.server.ts", "index.client.ts", "server", "shared", "assets", "THIRD-PARTY-NOTICES.txt"]) {
      expect(INSTALL_KEEP).toContain(entry);
    }
    const manifest = JSON.parse(readFileSync(path.join(root, "paseo-plugin.json"), "utf8")) as { icon?: string; requirements: { paseo: string } };
    expect(manifest.requirements.paseo).toBe(">=0.20.0");
    expect(INSTALL_KEEP).toContain(manifest.icon!.split("/")[0]);
  });

  it("knows Paseo's staging directories and nothing else", async () => {
    const { isStagingRoot } = await import("../../scripts/build-client.mjs");
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    for (const dir of [`/h/.paseo/plugins/.staging/${id}/checkout`, `/h/.paseo/plugins/.staging/${id}/checkout/sub`, `/h/plugins/.staging/${id}/node_modules/better-paseo`, `/h/plugins/.staging/${id}/node_modules/@scope/pkg`]) {
      expect(isStagingRoot(dir), dir).toBe(true);
    }
    for (const dir of ["/h/workspace/better-paseo", `/h/plugins/.staging/${id}`, `/h/plugins/.staging/not-a-uuid/checkout`, `/h/plugins/.staging/${id}/other`, `/h/plugins/better-paseo/${id}/checkout`, `/h/x/plugins/.staging/${id}/checkoutx`]) {
      expect(isStagingRoot(dir), dir).toBe(false);
    }
  });
  it("leaves no build in the checkout: index.client.ts would shadow the source, and the server chunk stays null", () => {
    expect(existsSync(path.join(root, "index.client.ts"))).toBe(false);
    expect(TASKS_CHUNK).toBeNull();
    expect(HIGHLIGHT_WORKER).toBeNull();
  });

  it("passes the exact source to the factory across quotes, backslashes and line breaks", async () => {
    const { clientEntry } = await import("../../scripts/build-client.mjs");
    const source = "const label = \"it's a test\";\r\n" + "const path = 'a\\\\b\\'c';\n" + 'const quote = "\\\"";\t';
    const entry = ts.createSourceFile("index.client.ts", clientEntry(source), ts.ScriptTarget.Latest);
    const literals: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isNewExpression(node) && node.expression.getText(entry) === "Function") {
        const body = node.arguments?.[3];
        if (body && ts.isStringLiteral(body)) literals.push(body.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(entry);
    expect(literals).toEqual([source]);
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

  it("builds from gitFiles and stops esbuild before pruning staging so its executable can unlock", async () => {
    const { INSTALL_PRUNE } = await import("../../scripts/build-client.mjs");
    const temp = mkdtempSync(path.join(tmpdir(), "bp-install-"));
    try {
      const checkout = path.join(realpathSync(temp), "plugins/.staging/0f8fad5b-d9cb-469f-a165-70867728950e/checkout");
      mkdirSync(checkout, { recursive: true });
      const manifest = JSON.parse(readFileSync(path.join(root, "paseo-plugin.json"), "utf8")) as { gitFiles: string[]; icon: string };
      // Paseo includes the manifest automatically, then checks out only the selected paths.
      for (const entry of ["paseo-plugin.json", ...manifest.gitFiles]) {
        cpSync(path.join(root, entry), path.join(checkout, entry), { recursive: true });
      }
      for (const entry of ["test", "docs", "tools", "skills"]) {
        expect(existsSync(path.join(checkout, entry)), entry).toBe(false);
      }
      // Node resolves the module URL through directory aliases but keeps the launch path in argv.
      const alias = path.join(temp, "linked-checkout");
      symlinkSync(checkout, alias, "junction");
      const script = path.join(alias, "scripts/build-client.mjs");
      const lock = JSON.parse(readFileSync(path.join(checkout, "package-lock.json"), "utf8")) as {
        packages: Record<string, { dev?: boolean; os?: string[]; cpu?: string[] }>;
      };
      for (const [dir, pkg] of Object.entries(lock.packages)) {
        if (!dir || pkg.dev || (pkg.os && !pkg.os.includes(process.platform)) || (pkg.cpu && !pkg.cpu.includes(process.arch))) continue;
        cpSync(path.join(root, dir), path.join(checkout, dir), { recursive: true, dereference: true });
      }

      // Check stop order on every platform and native executable locking on Windows.
      const preload = path.join(temp, "locked-esbuild.cjs");
      writeFileSync(preload, `
        const assert = require("node:assert/strict");
        const fs = require("node:fs");
        const { createRequire, syncBuiltinESMExports } = require("node:module");
        const path = require("node:path");
        const { Worker } = require("node:worker_threads");
        const requireFromBuild = createRequire(process.argv[1]);
        const esbuild = requireFromBuild("esbuild");
        let stopped = false;
        require.cache[requireFromBuild.resolve("esbuild")].exports = {
          ...esbuild,
          async stop() {
            await esbuild.stop();
            stopped = true;
          },
        };
        const rmSync = fs.rmSync;
        function holdWindowsExecutable() {
          // A second esbuild service keeps the real executable mapped briefly after stop().
          const signal = new Int32Array(new SharedArrayBuffer(4));
          const hold = () => {
            const { workerData: { modulePath, signal } } = require("node:worker_threads");
            const esbuild = require(modulePath);
            esbuild.transform("1").then(() => {
              Atomics.store(signal, 0, 1);
              Atomics.notify(signal, 0);
              Atomics.wait(signal, 0, 1, 10_000);
              setTimeout(() => esbuild.stop(), 500);
            }, (error) => {
              console.error(error);
              Atomics.store(signal, 0, -1);
              Atomics.notify(signal, 0);
            });
          };
          new Worker("(" + hold.toString() + ")()", {
            eval: true, execArgv: [], workerData: { modulePath: requireFromBuild.resolve("esbuild"), signal },
          });
          try {
            Atomics.wait(signal, 0, 0, 10_000);
            assert.equal(Atomics.load(signal, 0), 1, "the second esbuild service must be running");
            const binary = requireFromBuild.resolve("@esbuild/win32-" + process.arch + "/esbuild.exe");
            assert.throws(() => rmSync(binary), { code: /^(EPERM|EBUSY|EACCES)$/ });
          } finally {
            Atomics.store(signal, 0, 2);
            Atomics.notify(signal, 0);
          }
        }
        fs.rmSync = (target, options) => {
          if (target === path.join(process.cwd(), "node_modules")) {
            assert.ok(stopped, "EPERM: esbuild is still running");
            assert.ok(options.maxRetries > 0 && options.retryDelay > 0, "allow time for the executable to unlock");
            if (process.platform === "win32") holdWindowsExecutable();
          }
          rmSync(target, options);
        };
        syncBuiltinESMExports();
      `);
      const run = spawnSync(process.execPath, ["--require", preload, script, "--install"], {
        cwd: checkout, encoding: "utf8", timeout: 90_000,
      });
      expect(run.error).toBeUndefined();
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toContain("build-client: bundle");
      expect(readdirSync(checkout).filter((entry) => INSTALL_PRUNE.includes(entry))).toEqual([]);
      for (const entry of [
        "index.client.ts", "index.server.ts", "tsconfig.json", "package.json", manifest.icon,
        "LICENSE", "THIRD-PARTY-NOTICES.txt", "assets/tool-marks/pinky-LICENSE.txt", "assets/tool-marks/pinky-face-large.svg",
      ]) {
        expect(existsSync(path.join(checkout, entry)), entry).toBe(true);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);

  it("splits the Tasks board off, shares every module both sides need, and copies none", async () => {
    const { clientEntry, chunkModule } = await import("../../scripts/build-client.mjs");
    const built = await clientBuild();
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

describe("third-party notices", () => {
  const temp = mkdtempSync(path.join(tmpdir(), "bp-notices-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const pkg = (dir: string, name: string, license?: [string, string]) => {
    write(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
    write(path.join(dir, "index.js"), "export {};");
    if (license) write(path.join(dir, license[0]), license[1]);
  };
  const plugin = path.join(temp, "plugin");
  pkg(path.join(plugin, "node_modules/a"), "a", ["LICENSE", "license of a"]);
  pkg(path.join(plugin, "node_modules/a/node_modules/b"), "b", ["LICENSE-MIT", "license of b"]);
  pkg(path.join(plugin, "node_modules/@s/c"), "@s/c", ["licence.md", "license of c"]);
  pkg(path.join(plugin, "node_modules/bare"), "bare");
  write(path.join(plugin, "server/own.ts"), "export {};");
  write(path.join(temp, "elsewhere/loose.js"), "export {};");
  // A checkout whose node_modules is a link to another's, as `npm link` or a shared tree leaves it.
  const linked = path.join(temp, "linked");
  mkdirSync(linked);
  symlinkSync(path.join(plugin, "node_modules"), path.join(linked, "node_modules"), "junction");

  it("credits each file to its innermost package, through links, and skips the plugin's own source", async () => {
    const { collectNotices, packageOf } = await import("../../scripts/build-client.mjs");
    expect(packageOf(plugin, "server/own.ts")).toBeNull();
    expect(packageOf(plugin, "(disabled):fs")).toBeNull();
    expect(packageOf(plugin, "bc-tasks-shared:bc-tasks-shared")).toBeNull();
    expect(packageOf(plugin, "node_modules/a/node_modules/b/index.js")?.name).toBe("b");
    expect(collectNotices(plugin, ["node_modules/a/index.js", "node_modules/a/node_modules/b/index.js", "node_modules/@s/c/index.js", "server/own.ts"]))
      .toEqual(["@s/c@1.0.0\nlicense of c", "a@1.0.0\nlicense of a", "b@1.0.0\nlicense of b"]);
    expect(collectNotices(linked, ["node_modules/a/index.js"])).toEqual(["a@1.0.0\nlicense of a"]);
  });

  it("fails rather than leave a bundled package out", async () => {
    const { collectNotices } = await import("../../scripts/build-client.mjs");
    expect(() => collectNotices(plugin, ["node_modules/bare/index.js"])).toThrow("missing license for bare");
    expect(() => collectNotices(plugin, ["../elsewhere/loose.js"])).toThrow("cannot tell which package");
    expect(() => collectNotices(plugin, ["node_modules/gone/index.js"])).toThrow("bundled input not found");
  });

  it("reads which grammar and theme files a NOTICE covers", async () => {
    const { coveredFiles } = await import("../../scripts/build-client.mjs");
    const { noticeSections } = await import("../../scripts/highlight-notices.mjs");
    const rule = "=".repeat(40);
    const notice = `HEADER\n${rule}\nFiles:   a.json, b.json\nLicense: x\n${"-".repeat(40)}\nMIT A\n${rule}\nFiles:   c.json\n---\nMIT C\n`;
    expect(noticeSections(notice).map((section) => section.files)).toEqual([["a.json", "b.json"], ["c.json"]]);
    expect([...coveredFiles(notice)]).toEqual(["a.json", "b.json", "c.json"]);
  });
});

describe("managed-install locale packs", () => {
  it("keeps JSON locale packs out of client bundles and serves verified packs via i18n.locale-pack RPC", async () => {
    const built = await clientBuild();
    const { clientEntry, installOutputs } = await import("../../scripts/build-client.mjs");
    const { hashLocaleMessages } = await import("../../shared/i18n");

    // Non-builtin JSON locale files must never be bundled into index.client.ts or tasks-chunk.ts.
    expect([...built.mainInputs].some((file) => file.startsWith("client/i18n/locales/"))).toBe(false);
    expect([...built.chunkInputs].some((file) => file.startsWith("client/i18n/locales/"))).toBe(false);
    expect(built.localeManifest?.ja?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(built.localeManifest?.ko?.hash).toMatch(/^[0-9a-f]{64}$/);
    // Main bundle budget: stays lean with all remote locale packs (~147 KB ja+ko) excluded.
    expect(Buffer.byteLength(clientEntry(built.main))).toBeLessThanOrEqual(1_500_000);

    // Compile the server with generated server/locale-packs.ts and invoke i18n.locale-pack RPC.
    const install = await installOutputs(root, { staging: false, built });
    const localePacksSource = install.files.get("server/locale-packs.ts")!;
    const compiled = await build({
      absWorkingDir: root,
      entryPoints: ["index.server.ts"],
      bundle: true,
      platform: "node",
      format: "cjs",
      write: false,
      external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"],
      plugins: [{
        name: "installed-locale-packs",
        setup(b) {
          b.onLoad({ filter: /server\/locale-packs\.ts$/ }, () => ({ contents: localePacksSource, loader: "ts" }));
        },
      }],
    });
    const saved = process.env.PASEO_HOME;
    const home = mkdtempSync(path.join(tmpdir(), "bp-installed-locale-"));
    process.env.PASEO_HOME = home;
    try {
      const mod = { exports: {} as { default?: (server: unknown) => void } };
      new Function("require", "module", "exports", compiled.outputFiles[0]!.text)(createRequire(path.join(root, "package.json")), mod, mod.exports);
      const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
      mod.exports.default!({
        registerSettings: () => ({ read: async () => ({ status: "invalid", revision: "test", error: "test" }), subscribe: () => () => {} }),
        addHook: () => () => {},
        handle: (contract: { name: string }, fn: (input: unknown) => Promise<unknown>) => handlers.set(contract.name, fn),
      });
      const handler = handlers.get("i18n.locale-pack")!;
      expect(handler).toBeTypeOf("function");

      for (const loc of ["ja", "ko"] as const) {
        const entry = built.localeManifest[loc]!;
        const ok = await handler({
          locale: loc,
          expectedVersion: entry.version,
          expectedHash: entry.hash,
        }) as { ok: boolean; locale?: string; hash?: string; messages?: unknown };
        expect(ok.ok).toBe(true);
        expect(ok.locale).toBe(loc);
        expect(hashLocaleMessages(ok.messages)).toBe(entry.hash);
      }

      const jaManifest = built.localeManifest.ja!;
      const mismatch = await handler({
        locale: "ja",
        expectedVersion: jaManifest.version,
        expectedHash: "0".repeat(64),
      }) as { ok: boolean; error?: string };
      expect(mismatch).toMatchObject({ ok: false, error: "version_mismatch" });

      const missing = await handler({
        locale: "fr",
        expectedVersion: "1",
        expectedHash: "0".repeat(64),
      }) as { ok: boolean; error?: string };
      expect(missing).toMatchObject({ ok: false, error: "unsupported_locale" });
    } finally {
      if (saved === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = saved;
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
