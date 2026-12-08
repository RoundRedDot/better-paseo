import { existsSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// A managed install has no `node_modules`: the install build bundles the
// highlighter (`server/highlight-dependencies.ts`) and then removes them
// (`scripts/build-client.mjs`). Paseo still compiles the server from source
// there, and it resolves type-only imports too ("Could not resolve type
// dependency"), so the server may import only what the host provides. A
// package import anywhere else on the server would compile in a checkout and
// fail every install and update. The install also removes the client source,
// tests and build tools (`INSTALL_PRUNE`), so the server may not reach them.

const root = path.resolve(__dirname, "../..");
/** Replaced by its own bundle at install, so its imports never reach Paseo. */
const BUNDLED = path.join(root, "server/highlight-dependencies.ts");

/** What Paseo's server compile resolves without the plugin's packages (`compiler-build.ts`). */
function hostProvided(specifier: string, typeOnly: boolean): boolean {
  if (isBuiltin(specifier) || specifier === "@types/node") return true;
  if (specifier === "@getpaseo/plugin" || specifier.startsWith("@getpaseo/plugin/")) return true;
  if (/^zod(\/|$)/.test(specifier)) return true;
  return typeOnly && specifier.startsWith("@getpaseo/protocol/");
}

function resolveLocal(from: string, specifier: string): string {
  const base = path.resolve(path.dirname(from), specifier);
  for (const file of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  throw new Error(`cannot resolve ${specifier} from ${path.relative(root, from)}`);
}

/** Every import a file makes, as Paseo's reader sees it: declarations, `import()` types, dynamic imports and requires. */
function importsOf(file: string): { specifier: string; typeOnly: boolean }[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found: { specifier: string; typeOnly: boolean }[] = [];
  const add = (node: ts.Node | undefined, typeOnly: boolean) => {
    if (node && ts.isStringLiteralLike(node)) found.push({ specifier: node.text, typeOnly });
  };
  const onlyTypes = (bindings: ts.NamedImportBindings | ts.NamedExportBindings | undefined) =>
    !!bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
    bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      add(node.moduleSpecifier, !!clause?.isTypeOnly || (!clause?.name && onlyTypes(clause?.namedBindings)));
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, node.isTypeOnly || onlyTypes(node.exportClause));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], false);
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require") add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Package imports the server reaches outside the bundled highlighter, with their importer, and every local file it reaches. */
function serverImports(entry: string): { packages: string[]; files: string[] } {
  const seen = new Set<string>();
  const offending: string[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file === BUNDLED) return;
    for (const { specifier, typeOnly } of importsOf(file)) {
      if (specifier.startsWith(".")) walk(resolveLocal(file, specifier));
      else if (!hostProvided(specifier, typeOnly)) offending.push(`${path.relative(root, file)}: ${specifier}${typeOnly ? " (type)" : ""}`);
    }
  };
  walk(entry);
  expect(seen.has(BUNDLED)).toBe(true);
  return { packages: offending, files: [...seen].map((file) => path.relative(root, file)) };
}

describe("installed server imports", () => {
  it("reach no package of the plugin's own outside the bundled highlighter", () => {
    expect(serverImports(path.join(root, "index.server.ts")).packages).toEqual([]);
  });

  it("reach no file the install removes", async () => {
    const { INSTALL_PRUNE } = await import("../../scripts/build-client.mjs");
    const { files } = serverImports(path.join(root, "index.server.ts"));
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((file) => INSTALL_PRUNE.includes(file.split(path.sep)[0]!))).toEqual([]);
  });

  it("would catch a type-only package import", () => {
    expect(importsOf(path.join(root, "server/highlight-dependencies.ts"))).toContainEqual({ specifier: "@shikijs/core", typeOnly: true });
    expect(hostProvided("@shikijs/core", true)).toBe(false);
    expect(hostProvided("@getpaseo/protocol/agent-types", true)).toBe(true);
    expect(hostProvided("@getpaseo/protocol/agent-types", false)).toBe(false);
  });
});
