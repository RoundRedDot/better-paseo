import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

const directory = new URL("../../client/tasks/data/", import.meta.url);

function inside(node: ts.Node, ancestor: ts.Node): boolean {
  return node.pos >= ancestor.pos && node.end <= ancestor.end;
}

function isBinding(node: ts.Declaration): boolean {
  return ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isParameter(node) ||
    ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node);
}

/** Legacy Hermes can reuse loop-local bindings across iterations, including in new Function. */
function loopCaptures(program: ts.Program, source: ts.SourceFile) {
  const checker = program.getTypeChecker();
  const findings: { site: string; line: number }[] = [];
  function visit(node: ts.Node) {
    if (ts.isFunctionLike(node)) {
      const loops: ts.IterationStatement[] = [];
      for (let parent: ts.Node | undefined = node.parent; parent && !ts.isFunctionLike(parent); parent = parent.parent) {
        if (ts.isIterationStatement(parent, false) && inside(node, parent.statement)) loops.push(parent);
      }
      if (loops.length) {
        const captured = new Set<string>();
        function read(child: ts.Node) {
          if (ts.isTypeNode(child)) return;
          if (ts.isIdentifier(child)) {
            const symbol = ts.isShorthandPropertyAssignment(child.parent)
              ? checker.getShorthandAssignmentValueSymbol(child.parent) : checker.getSymbolAtLocation(child);
            if (symbol?.declarations?.some((declaration) => isBinding(declaration) && !inside(declaration, node) &&
                loops.some((loop) => inside(declaration, loop)))) captured.add(child.text);
          }
          ts.forEachChild(child, read);
        }
        ts.forEachChild(node, read);
        if (captured.size) {
          const loop = loops[0]!;
          const heading = source.text.slice(loop.getStart(source), loop.statement.getStart(source)).trim().replace(/\s+/g, " ");
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          findings.push({ site: `${source.fileName.split("/").at(-1)}: ${heading} → ${[...captured].sort().join(", ")}`, line });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return findings;
}

it("keeps callbacks from capturing loop-local bindings in Tasks data", () => {
  const files = readdirSync(directory).filter((name) => name.endsWith(".ts"))
    .map((name) => fileURLToPath(new URL(name, directory)));
  const program = ts.createProgram(files, { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest });
  const findings = files.flatMap((file) => loopCaptures(program, program.getSourceFile(file)!));
  expect(findings.map(({ site, line }) => `${site} (callback line ${line})`)).toEqual([]);
});

it("checks binding ownership across loop kinds and respects shadowing", () => {
  const file = "/loop-captures-fixture.ts";
  const source = ts.createSourceFile(file, `
    const outer = 0;
    for (let i = 0; i < 1; i++) {
      use(() => i);
      use((i: number) => i + outer);
    }
    for (const name in object) { use(() => ({ name })); }
    for (const { item } of items) { use(() => () => item); }
    while (condition) { const local = 1; use(() => local); }
    do { const end = 1; use(() => end); } while (condition);
  `, ts.ScriptTarget.Latest, true);
  const options = { noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => name === file ? source : undefined;
  const program = ts.createProgram([file], options, host);
  expect(loopCaptures(program, source).map(({ site }) => site.split(" → ")[1]))
    .toEqual(["i", "name", "item", "local", "end"]);
});
