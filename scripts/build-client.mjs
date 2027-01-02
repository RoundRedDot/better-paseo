#!/usr/bin/env node
// Install-time client build: a smaller catalog for every reconnect.
//
//   node scripts/build-client.mjs             sizes only, writes nothing
//   node scripts/build-client.mjs --out <dir> writes index.client.ts and tasks-chunk.ts into <dir>
//   node scripts/build-client.mjs --install   the manifest's build step (paseo-plugin.json)
//
// Paseo compiles `index.client.ts(x)` with esbuild, without minifying, and
// sends the result to the app inside the plugin catalog, again on every
// reconnect. Paseo's own entry lookup takes `index.client.ts` before
// `index.client.tsx`, and its manifest `build` runs before that lookup, on
// installs and updates only (never for a directory source, so a checkout
// keeps compiling from source). This script makes two things there:
//
// 1. `index.client.ts`: the bundle, built with the host's options plus
//    `minify`, carried as a string the file evaluates with `new Function`.
//    As code the host would print it back out (about a third larger); as a
//    string it travels as is.
// 2. `server/tasks-chunk.ts`: the Tasks board's code (`client/tasks/chunk/
//    entry.ts`) and Better Paseo's settings page, left out of the bundle; the
//    plugin server sends it when the board, its sidebar entry or the
//    settings page first show (`tasksChunkRpc`), and the client keeps it
//    across reconnects (`chunk/remote.ts`).
// 3. In Paseo's staging directory only: `server/highlight-worker-source.ts`
//    holding the highlight worker as one script (`server/highlight-worker.ts`
//    with Shiki, its grammars and themes), `server/highlight-dependencies.ts`
//    replaced by a stub the server never calls once it has the worker, and
//    `THIRD-PARTY-NOTICES.txt` with the license of every package the client
//    bundle, the chunk and that bundle hold, plus the grammar and theme
//    licenses in `licenses/`. Then `node_modules` goes, as does everything
//    else the install does not read at runtime (`INSTALL_PRUNE`): the
//    client source and the tests, docs and build tools.
//
// The chunk must not hold copies of modules the bundle holds (one enabled
// store, one board session, one language), so every module both would
// contain stays in the bundle and reaches the chunk through
// `bc-tasks-shared`, a registry of those modules' exports. The registry
// holds only the names the chunk imports (`sharedNames`), as getters, so a
// shared module's other exports can still be tree-shaken out of the bundle;
// a chunk that takes a whole namespace (`import * as`, `export *`) gets it
// all. Sharing a name keeps its code in the bundle, which can pull in more,
// so the two builds repeat until the shared names hold still.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Paseo's client externals (`packages/server/src/server/plugins/compiler.ts`). */
export const HOST_EXTERNALS = [
  "@getpaseo/plugin",
  "@getpaseo/plugin/client",
  "@getpaseo/plugin/client/ui",
  "@getpaseo/plugin/client/react-native",
  "@tanstack/react-query",
  "react",
  "react/jsx-runtime",
  "react-native",
  "zod",
];

const SHARED_PREFIX = "bc-shared:";
const CHUNK_ENTRY = "client/tasks/chunk/entry.ts";
const CHUNK_DIR = "client/tasks/chunk";
const I18N_DIR = "client/i18n";
const LOCALE_PACK_VERSION = "1";

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

/** Reads `client/i18n/locales/*.json` and builds manifest + compiled server packs. */
export function buildLocalePacks(root = ROOT) {
  const dir = path.join(root, I18N_DIR, "locales");
  const manifest = {};
  const packs = {};
  if (!existsSync(dir)) return { manifest, packs };
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const locale = name.slice(0, -".json".length);
    const messages = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
    const hash = createHash("sha256").update(canonicalJson(messages)).digest("hex");
    manifest[locale] = { version: LOCALE_PACK_VERSION, hash };
    packs[locale] = { locale, version: LOCALE_PACK_VERSION, hash, messages };
  }
  return { manifest, packs };
}

/** The server's compiled JSON locale packs (`server/locale-packs.ts`). */
export function localePacksModule(packs) {
  return [
    "// Generated by scripts/build-client.mjs at install. Do not edit or commit.",
    `export const LOCALE_PACKS = ${JSON.stringify(packs)} as Record<string, { readonly locale: string; readonly version: string; readonly hash: string; readonly messages: Record<string, unknown> }>;`,
    "",
  ].join("\n");
}

/** The host's client options (compiler.ts), minified. */
function hostOptions(root) {
  return {
    bundle: true,
    format: "cjs",
    jsx: "automatic",
    platform: "neutral",
    target: "es2020",
    mainFields: ["module", "main"],
    supported: { "async-await": false },
    external: HOST_EXTERNALS,
    treeShaking: true,
    minify: true,
    write: false,
    metafile: true,
    logLevel: "silent",
    absWorkingDir: root,
  };
}

/**
 * The host's post-pass (`makeHermesInteropEager`), which it cannot apply
 * inside a string, and in its minified spelling. esbuild's `__copyProps`
 * makes one getter per export in a `for (let ... of ...)` loop, and Hermes
 * gives every closure made in such a loop the last value, so each named
 * import would read the last export. The host swaps the getter for a value
 * (`get: () => from[key]`); minified it reads `get:()=>t[r]`. The helper
 * appears once per output, so anything else means esbuild changed it.
 */
const COPY_PROPS_GETTER = /\{get:\(\)=>([\w$]+)\[([\w$]+)\],enumerable:/g;

function hermesInterop(code, name) {
  const found = code.match(COPY_PROPS_GETTER) ?? [];
  if (found.length !== 1) throw new Error(`build-client: expected one esbuild __copyProps getter in the ${name}, found ${found.length}`);
  return code.replace(COPY_PROPS_GETTER, "{value:$1[$2],enumerable:");
}

function loadEsbuild(root) {
  return createRequire(path.join(root, "package.json"))("esbuild");
}

/** Files the output holds code from, relative to the root. */
function liveInputs(metafile) {
  const output = Object.values(metafile.outputs)[0];
  return new Set(Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput > 0).map(([file]) => file));
}

async function buildMain(esbuild, root, shared, chunkId, localeManifest) {
  const remote = path.join(root, CHUNK_DIR, "remote.ts");
  const localeRemote = path.join(root, I18N_DIR, "remote.ts");
  const result = await esbuild.build({
    ...hostOptions(root),
    entryPoints: [path.join(root, "index.client.tsx")],
    define: {
      __BC_TASKS_CHUNK_ID__: JSON.stringify(chunkId),
      __BC_LOCALE_MANIFEST__: JSON.stringify(localeManifest),
      // Bench builds send their load timing marks on their own (`client/debug/load-trace.ts`).
      __BC_LOAD_TRACE__: process.env.BC_LOAD_TRACE === "1" ? "true" : "false",
    },
    plugins: [
      {
        name: "bc-tasks-remote",
        setup(build) {
          // The bundle takes the chunk and non-builtin locale packs from the server, not from source.
          build.onResolve({ filter: /^\.\/source$/ }, (args) => {
            const dir = path.resolve(args.resolveDir);
            if (dir === path.join(root, CHUNK_DIR)) return { path: remote };
            if (dir === path.join(root, I18N_DIR)) return { path: localeRemote };
            return undefined;
          });
          build.onResolve({ filter: /^bc-tasks-shared$/ }, () => ({ path: "bc-tasks-shared", namespace: "bc-tasks-shared" }));
          build.onLoad({ filter: /.*/, namespace: "bc-tasks-shared" }, () => ({
            contents: sharedRegistry(root, shared),
            loader: "ts",
            resolveDir: root,
          }));
        },
      },
    ],
  });
  return { code: hermesInterop(result.outputFiles[0].text, "bundle"), inputs: liveInputs(result.metafile) };
}

/**
 * The registry module: for each shared file, the names the chunk imports, as
 * getters (live, like the import bindings they read), or the whole namespace
 * (`"*"`).
 */
function sharedRegistry(root, shared) {
  const files = [...shared.keys()].sort();
  const imports = [];
  const entries = [];
  files.forEach((file, index) => {
    const from = JSON.stringify(path.join(root, file));
    const key = JSON.stringify(SHARED_PREFIX + file);
    const names = shared.get(file);
    if (names === "*") {
      imports.push(`import * as m${index} from ${from};`);
      entries.push(`  ${key}: m${index},`);
      return;
    }
    const sorted = [...names].sort();
    if (sorted.length === 0) {
      imports.push(`import ${from};`);
      entries.push(`  ${key}: {},`);
      return;
    }
    const locals = sorted.map((_, at) => `m${index}_${at}`);
    imports.push(`import { ${sorted.map((name, at) => `${JSON.stringify(name)} as ${locals[at]}`).join(", ")} } from ${from};`);
    const getters = sorted.map((name, at) => `get ${JSON.stringify(name)}() { return ${locals[at]}; }`);
    entries.push(`  ${key}: { ${getters.join(", ")} },`);
  });
  return `${imports.join("\n")}\nexport default {\n${entries.join("\n")}\n};\n`;
}

const SHARED_SPECIFIER = /(?:^|[;\n])\s*(import|export)\s*([^;]*?)\s*from\s*"(bc-shared:[^"]+)"/g;
const SHARED_BARE_IMPORT = /(?:^|[;\n])\s*import\s*"(bc-shared:[^"]+)"/g;

/**
 * The names an unminified ESM build of the chunk imports from each shared
 * module: `{ a, b as c }` gives `a` and `b`, a default import `default`, and
 * `* as` or `export *` the whole namespace (`"*"`).
 */
export function sharedNames(code) {
  const found = new Map();
  const add = (file, names) => {
    const known = found.get(file);
    if (known === "*" || names === "*") {
      found.set(file, "*");
      return;
    }
    found.set(file, new Set([...(known ?? []), ...names]));
  };
  for (const [, keyword, clause, specifier] of code.matchAll(SHARED_SPECIFIER)) {
    const file = specifier.slice(SHARED_PREFIX.length);
    if (clause.includes("*")) {
      add(file, "*");
      continue;
    }
    const names = [];
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name) names.push(name.replace(/^"|"$/g, ""));
      }
    }
    // `import x from`, `import x, { ... } from`: a default import.
    if (keyword === "import" && /^[\w$]+\s*(,|$)/.test(clause.trim())) names.push("default");
    add(file, names);
  }
  for (const [, specifier] of code.matchAll(SHARED_BARE_IMPORT)) add(specifier.slice(SHARED_PREFIX.length), []);
  return found;
}

async function buildChunk(esbuild, root, mainInputs) {
  const shareFrom = (build) => {
    build.onResolve({ filter: /^\./ }, async (args) => {
      if (args.pluginData?.bcInner) return undefined;
      const resolved = await build.resolve(args.path, { resolveDir: args.resolveDir, kind: args.kind, pluginData: { bcInner: true } });
      if (resolved.errors.length > 0) return { errors: resolved.errors };
      const file = path.relative(root, resolved.path).split(path.sep).join("/");
      if (!mainInputs.has(file)) return { path: resolved.path };
      return { path: SHARED_PREFIX + file, external: true };
    });
  };
  const result = await esbuild.build({
    ...hostOptions(root),
    entryPoints: [path.join(root, CHUNK_ENTRY)],
    plugins: [{ name: "bc-tasks-shared", setup: shareFrom }],
  });
  // The same chunk as ESM, unminified, only to read the names it takes from the bundle.
  const esm = await esbuild.build({
    ...hostOptions(root),
    entryPoints: [path.join(root, CHUNK_ENTRY)],
    format: "esm",
    minify: false,
    metafile: false,
    plugins: [{ name: "bc-tasks-shared", setup: shareFrom }],
  });
  return {
    code: hermesInterop(result.outputFiles[0].text, "Tasks chunk"),
    inputs: liveInputs(result.metafile),
    shared: sharedNames(esm.outputFiles[0].text),
  };
}

/** `shared` with `more` added, or null when `more` adds nothing. */
function mergeShared(shared, more) {
  let grew = false;
  const merged = new Map(shared);
  for (const [file, names] of more) {
    const known = merged.get(file);
    if (known === "*") continue;
    if (names === "*") {
      merged.set(file, "*");
      grew = true;
      continue;
    }
    const next = new Set(known ?? []);
    for (const name of names) next.add(name);
    if (!known || next.size !== known.size) {
      merged.set(file, next);
      grew = true;
    }
  }
  return grew ? merged : null;
}

/**
 * Both builds, repeated until the bundle holds every module the chunk takes
 * from it. Returns the bundle and chunk code, the chunk's id (a hash of its
 * code, which the bundle is built with), and what each holds.
 */
export async function buildClient({ root = ROOT } = {}) {
  const esbuild = loadEsbuild(root);
  const { manifest: localeManifest, packs: localePacks } = buildLocalePacks(root);
  let shared = new Map();
  for (let round = 0; round < 8; round++) {
    const main = await buildMain(esbuild, root, shared, "pending", localeManifest);
    const chunk = await buildChunk(esbuild, root, main.inputs);
    const grown = mergeShared(shared, chunk.shared);
    if (!grown) {
      const chunkId = createHash("sha256").update(chunk.code).digest("hex").slice(0, 16);
      const final = await buildMain(esbuild, root, shared, chunkId, localeManifest);
      return { main: final.code, mainInputs: final.inputs, chunk: chunk.code, chunkInputs: chunk.inputs, chunkId, shared, localeManifest, localePacks };
    }
    shared = grown;
  }
  throw new Error("build-client: the shared modules did not settle");
}

/** The entry Paseo compiles: the bundle as a string, evaluated with the host's `require`. */
export function clientEntry(main) {
  // esbuild emits mostly double quotes. Keep JSON's control and backslash escapes.
  const source = JSON.stringify(main).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'");
  return [
    "// Generated by scripts/build-client.mjs at install. Do not edit or commit.",
    "// The client bundle, minified, kept in a string so the host's compile",
    "// passes it through as it is; see the script.",
    "declare const require: (id: string) => unknown;",
    "const bundle = { exports: {} as { default?: unknown } };",
    // A fresh record of this load's timing marks (`client/debug/load-marks.ts`).
    "const marks: Record<string, number> = { \"entry.start\": Date.now() };",
    "(globalThis as Record<string, unknown>).__bcLoadMarks = marks;",
    `const factory = new Function("require", "module", "exports", '${source}');`,
    "marks[\"entry.compiled\"] = Date.now();",
    "factory(require, bundle, bundle.exports);",
    "marks[\"entry.evaluated\"] = Date.now();",
    // A function declaration, not `export default bundle.exports.default`: the
    // host's eager interop copies the exports before this module's body runs,
    // when only hoisted declarations hold their value.
    "export default function contribute(client: unknown): unknown {",
    "  return (bundle.exports.default as (client: unknown) => unknown)(client);",
    "}",
    "",
  ].join("\n");
}

/** The server's copy of the chunk (`server/tasks-chunk.ts`). */
export function chunkModule(chunkId, chunk) {
  return [
    "// Generated by scripts/build-client.mjs at install. Do not edit or commit.",
    `export const TASKS_CHUNK = { id: ${JSON.stringify(chunkId)}, code: ${JSON.stringify(chunk)} } as { id: string; code: string } | null;`,
    "",
  ].join("\n");
}

/**
 * Whether `root` is where Paseo runs a managed install's build steps:
 * `$PASEO_HOME/plugins/.staging/<uuid>/checkout` for Git, or
 * `.../.staging/<uuid>/node_modules/<package>` for npm (Paseo's
 * `managed-source.ts`), optionally followed by the plugin's subdirectory.
 */
export function isStagingRoot(root) {
  const posix = path.resolve(root).split(path.sep).join("/");
  return /\/plugins\/\.staging\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:checkout|node_modules\/(?:@[^/]+\/)?[^/]+)(?:\/.*)?$/i.test(posix);
}

/**
 * The package a bundled file belongs to, or null for the plugin's own source.
 * Reads the real path, so a symlinked `node_modules` or a linked workspace
 * still names its package, and takes the innermost `node_modules/<name>`, so
 * a nested copy is not credited to the package that holds it.
 */
export function packageOf(root, input) {
  // esbuild names inputs outside the file namespace `<namespace>:<path>` (`(disabled):fs`, the
  // chunk's `bc-tasks-shared:` registry); they hold no package code. A drive letter is a file.
  if (/^(?![A-Za-z]:[\\/])[^/\\]*:/.test(input)) return null;
  const file = path.resolve(root, input);
  if (!existsSync(file)) throw new Error(`build-client: bundled input not found: ${input}`);
  const real = realpathSync(file).split(path.sep).join("/");
  const at = real.lastIndexOf("/node_modules/");
  if (at < 0) {
    const own = realpathSync(root).split(path.sep).join("/");
    if (real === own || real.startsWith(`${own}/`)) return null;
    throw new Error(`build-client: cannot tell which package bundled file ${input} belongs to`);
  }
  const match = /^((?:@[^/]+\/)?[^/]+)\//.exec(real.slice(at + "/node_modules/".length));
  if (!match) throw new Error(`build-client: cannot tell which package bundled file ${input} belongs to`);
  return { name: match[1], dir: real.slice(0, at + "/node_modules/".length) + match[1] };
}

/** Each third-party package among `inputs`, with its version and license text, sorted by name. */
export function collectNotices(root, inputs) {
  const packages = new Map();
  for (const input of inputs) {
    const owner = packageOf(root, input);
    if (owner) packages.set(owner.dir, owner);
  }
  return [...packages.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir))
    .map(({ name, dir }) => {
      const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
      if (pkg.name !== name) throw new Error(`build-client: ${dir} holds ${pkg.name}, not ${name}`);
      const filename = readdirSync(dir).find((file) => /^licen[sc]e(?:[.-]|$)/i.test(file));
      if (!filename) throw new Error(`build-client: missing license for ${name}`);
      return `${name}@${pkg.version}\n${readFileSync(path.join(dir, filename), "utf8")}`;
    });
}

/** The grammar and theme licenses, kept in the repository (`scripts/highlight-notices.mjs` writes them). */
export const GRAMMAR_NOTICES = "licenses/highlight-grammars-themes.txt";

/** Every `<name>.json` a notice file's `Files:` lines cover. */
export function coveredFiles(text) {
  const files = new Set();
  for (const [, list] of text.matchAll(/^Files:\s+(.+)$/gm)) {
    for (const file of list.split(",")) files.add(file.trim());
  }
  return files;
}

/**
 * The grammars and themes a highlighter bundle holds. Shiki's
 * `@shikijs/langs` and `@shikijs/themes` carry the data of `tm-grammars` and
 * `tm-themes`, which keep each one's upstream license; a module can hold
 * several grammars (`html` embeds `javascript` and `css`).
 */
export async function highlightAssets(root, inputs) {
  const grammars = new Set();
  const themes = new Set();
  for (const input of inputs) {
    const match = /\/node_modules\/@shikijs\/(langs|themes)\/dist\/([^/]+)\.mjs$/.exec(`/${input.split(path.sep).join("/")}`);
    if (!match) continue;
    const { default: data } = await import(pathToFileURL(path.resolve(root, input)).href);
    if (match[1] === "langs") for (const grammar of data) grammars.add(grammar.name);
    else themes.add(data.name);
  }
  return { grammars: [...grammars].sort(), themes: [...themes].sort() };
}

/**
 * The highlight worker (`server/highlight-worker.ts`) as one script, with the
 * files and the grammars and themes it holds. CommonJS, because the server
 * starts it with `new Worker(code, { eval: true })`, which runs a script, not
 * a module.
 */
export async function bundleHighlight(root = ROOT) {
  const result = await loadEsbuild(root).build({
    absWorkingDir: root,
    entryPoints: ["server/highlight-worker.ts"],
    bundle: true, platform: "node", format: "cjs", target: "es2022",
    minify: true, write: false, metafile: true, legalComments: "inline",
  });
  const inputs = [...liveInputs(result.metafile)];
  return { code: result.outputFiles[0].text, inputs, assets: await highlightAssets(root, inputs) };
}

/** The server's copy of the worker (`server/highlight-worker-source.ts`). */
export function highlightWorkerModule(code) {
  return [
    "// Generated by scripts/build-client.mjs at install. Do not edit or commit.",
    `export const HIGHLIGHT_WORKER = ${JSON.stringify(code)} as string | null;`,
    "",
  ].join("\n");
}

/**
 * What an install keeps in `server/highlight-dependencies.ts`. The worker
 * carries the highlighter, and the server builds one itself only without a
 * worker, so the server's copy would be megabytes Paseo compiles and never runs.
 */
export const HIGHLIGHT_DEPENDENCIES_STUB = [
  "// Generated by scripts/build-client.mjs at install. Do not edit or commit.",
  "// This install highlights in its worker (server/highlight-worker-source.ts).",
  "export async function buildEngine() {",
  '  throw new Error("better-paseo: this install highlights in its worker");',
  "}",
  "",
].join("\n");

/** Bundle the highlight worker for managed installs, with the notices of everything bundled. */
export async function buildHighlightDependencies(root = ROOT, extraInputs = []) {
  const { code, inputs, assets } = await bundleHighlight(root);
  const grammarNotices = readFileSync(path.join(root, GRAMMAR_NOTICES), "utf8");
  const covered = coveredFiles(grammarNotices);
  const uncovered = [...assets.grammars, ...assets.themes].filter((name) => !covered.has(`${name}.json`));
  if (uncovered.length > 0) {
    throw new Error(`build-client: ${GRAMMAR_NOTICES} has no license for ${uncovered.join(", ")}; run node scripts/highlight-notices.mjs`);
  }
  const notices = [
    "Third-party code bundled into this installation of Better Paseo.",
    ...collectNotices(root, [...inputs, ...extraInputs]),
    grammarNotices,
  ].join("\n\n");
  return { code, notices, inputs, assets };
}

const kb = (text) => `${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`;

/**
 * What a managed install drops once the build is done, relative to its root.
 * Paseo clones the whole repository, but at runtime it reads only the
 * manifest, the icon, `tsconfig.json` (for its import checks) and the server
 * source it compiles (`index.server.ts`, `server/`, `shared/`), plus the
 * generated `index.client.ts`. The client source is inside that bundle; the
 * server may not import it (Paseo's module boundary). Every top-level entry of
 * the repository is in this list or in `INSTALL_KEEP`; a unit test holds it.
 */
export const INSTALL_PRUNE = [
  ".github", "client", "docs", "index.client.tsx", "licenses", "node_modules", "package-lock.json",
  "scripts", "skills", "test", "tools", "vitest.config.ts", "vitest.integration.config.ts", "vitest.markdown.config.ts",
];

/** What a managed install keeps: what Paseo reads, the build's outputs, and the license and read-me files. */
export const INSTALL_KEEP = [
  ".git", ".gitignore", "LICENSE", "OVERVIEW.md", "README-zh.md", "README.md", "THIRD-PARTY-NOTICES.txt",
  "assets", "index.client.ts", "index.server.ts", "package.json", "paseo-plugin.json", "server", "shared", "tsconfig.json",
];

/**
 * What `--install` writes, relative to `root`, and what it then removes.
 * Paseo runs its build steps in `$PASEO_HOME/plugins/.staging/<uuid>/...`;
 * anywhere else (a checkout, a directory install, `--force`) the generated entry
 * would shadow the source from then on. The highlighter bundle replaces a source
 * file and the install drops `node_modules` and every other path in
 * `INSTALL_PRUNE`, so both happen only in staging: `--force` elsewhere keeps the
 * checkout's source and dependencies.
 */
export async function installOutputs(root = ROOT, { staging = isStagingRoot(root), built } = {}) {
  built ??= await buildClient({ root });
  const files = new Map([
    ["index.client.ts", clientEntry(built.main)],
    ["server/tasks-chunk.ts", chunkModule(built.chunkId, built.chunk)],
    ["server/locale-packs.ts", localePacksModule(built.localePacks)],
  ]);
  const highlight = staging ? await buildHighlightDependencies(root, [...built.mainInputs, ...built.chunkInputs]) : null;
  if (highlight) {
    files.set("server/highlight-worker-source.ts", highlightWorkerModule(highlight.code));
    files.set("server/highlight-dependencies.ts", HIGHLIGHT_DEPENDENCIES_STUB);
    files.set("THIRD-PARTY-NOTICES.txt", highlight.notices);
  }
  return { built, files, highlight, remove: staging ? INSTALL_PRUNE : [] };
}

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const install = args.includes("--install");
  const staging = isStagingRoot(ROOT);
  if (install && !staging && !args.includes("--force")) {
    throw new Error(`build-client: --install writes index.client.ts, which shadows index.client.tsx; ${ROOT} is not a Paseo install (use --out <dir>, or --force)`);
  }
  const built = await buildClient();
  const entry = clientEntry(built.main);
  const server = chunkModule(built.chunkId, built.chunk);
  console.log(`build-client: bundle ${kb(entry)}, Tasks chunk ${kb(built.chunk)} (${built.chunkId}), ${built.shared.size} shared modules`);
  if (install) {
    const { files, highlight, remove } = await installOutputs(ROOT, { staging, built });
    for (const [file, text] of files) writeFileSync(path.join(ROOT, ...file.split("/")), text);
    if (highlight) {
      console.log(`build-client: highlighter ${kb(highlight.code)}, ${highlight.assets.grammars.length} grammars, ${highlight.assets.themes.length} themes`);
    } else {
      console.log("build-client: not a Paseo staging directory, so the highlighter stays unbundled and node_modules stays");
    }
    // esbuild keeps its service process running from node_modules/@esbuild/<platform>,
    // and Windows refuses to delete a running executable (EPERM). Stop it first; the
    // retries cover the moment until the killed process lets go of the file.
    if (remove.length > 0) await loadEsbuild(ROOT).stop();
    // Last, once everything is written: this removes the script itself too.
    // Deleting entry by entry keeps the prune best-effort, so one locked path
    // (antimalware scan, open handle) warns instead of aborting half-way and
    // leaving a checkout that `plugin update` cannot repair (a directory source
    // never re-runs this script's build).
    const removed = [];
    for (const entry of remove) {
      try {
        rmSync(path.join(ROOT, entry), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        removed.push(entry);
      } catch (err) {
        console.warn(`build-client: could not remove ${entry}: ${err.message}`);
      }
    }
    if (removed.length > 0) console.log(`build-client: removed ${removed.join(", ")}`);
  } else if (outIndex >= 0) {
    const out = path.resolve(args[outIndex + 1] ?? "");
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "index.client.ts"), entry);
    writeFileSync(path.join(out, "tasks-chunk.ts"), server);
  }
}

// Node preserves directory aliases in argv but resolves them in the module URL.
if (process.argv[1] && path.relative(realpathSync(process.argv[1]), fileURLToPath(import.meta.url)) === "") {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
