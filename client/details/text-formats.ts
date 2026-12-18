const codeExtensions = new Set(`
  css scss sass less styl js jsx mjs cjs ts tsx mts cts vue svelte astro py pyw pyi pyx pxd rb ru go rs
  java kt kts swift m mm c h cc cpp hpp cs php lua dart scala sh bash zsh fish ps1 sql graphql proto gradle
  cmake groovy cxx hh hxx csx fs fsx r jl pl pm ex exs erl hrl clj hs zig nim v sol graphqls gql prisma bat
  cmd mk tf hcl nix bzl bazel ejs hbs handlebars pug jade twig liquid mustache aidl smali cljc cljs coffee
  elm ml mli pas asm s solidity vhd vhdl diff patch dockerfile podspec gemspec command
`.trim().split(/\s+/));

export function previewKind(path: string) {
  const name = path.split(/[\\/]/).pop()!.toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (ext === "mermaid" || ext === "mmd") return "mermaid";
  if (ext === "json" || ext === "csv" || ext === "tsv") return ext;
  if (codeExtensions.has(ext) || /^(dockerfile(\..+)?|makefile|jenkinsfile|fastfile|gemfile|rakefile|podfile)$/.test(name)) return "code";
  return "text";
}

// Keep the entire file inside one Mermaid fence, including literal backticks.
export function diagramMarkdown(text: string) {
  let size = 3;
  for (const run of text.match(/`+/g) ?? []) size = Math.max(size, run.length + 1);
  const fence = "`".repeat(size);
  return fence + "mermaid\n" + text + "\n" + fence;
}

export function parseTable(text: string, delimiter: "," | "\t") {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  let columns = 0;
  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined) return { error: "quotes" } as const;
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
      continue;
    }
    if (ch === delimiter || ch === "\r" || ch === "\n" || ch === undefined) {
      if (ch === undefined && !row.length && !field && !closed) break;
      row.push(field);
      field = "";
      closed = false;
      if (ch === delimiter) continue;
      if (ch === "\r" && text[i + 1] === "\n") i++;
      columns = Math.max(columns, row.length);
      rows.push(row);
      row = [];
      continue;
    }
    if (closed || (ch === '"' && field)) return { error: "quotes" } as const;
    if (ch === '"') quoted = true;
    else field += ch;
  }
  return { rows, columns };
}

export type JsonRow = {
  label: string;
  value: string;
  parent: number;
  depth: number;
  end: number;
};

// Validate with the native parser, then retain source tokens so large integers,
// repeated keys and the original order survive. A container spans [index, end).
export function parseJsonRows(text: string): JsonRow[] | null {
  const source = text.replace(/^\uFEFF/, "");
  try {
    JSON.parse(source);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const rows: JsonRow[] = [];
  const stack: { index: number; next: number }[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"\s*:?|[{}[\]]|[^\s,{}[\]"]+/g;
  let label = "";
  let match;
  while ((match = tokens.exec(source))) {
    const value = match[0].trimEnd();
    if (value.endsWith(":")) {
      label = value.slice(0, -1).trimEnd();
      continue;
    }
    if (value === "}" || value === "]") {
      const { index, next } = stack.pop()!;
      const row = rows[index]!;
      row.end = rows.length;
      row.value += value + " (" + next + ")";
      continue;
    }
    const parent = stack[stack.length - 1];
    const index = rows.length;
    rows.push({ label: label || (parent ? String(parent.next) : ""), value,
      parent: parent?.index ?? -1, depth: stack.length, end: index + 1 });
    if (parent) parent.next++;
    label = "";
    if (value === "{" || value === "[") stack.push({ index, next: 0 });
  }
  return rows;
}

export function visibleJsonRows(rows: JsonRow[], expanded: ReadonlySet<number>, query: string) {
  const result: number[] = [];
  const needle = query.trim().toLowerCase();
  if (needle) {
    const included = new Set<number>();
    rows.forEach((row, index) => {
      if (!row.label.toLowerCase().includes(needle) && !row.value.toLowerCase().includes(needle)) return;
      for (let i = index; i >= 0 && !included.has(i); i = rows[i]!.parent) included.add(i);
    });
    rows.forEach((_, i) => { if (included.has(i)) result.push(i); });
    return result;
  }
  for (let i = 0; i < rows.length; i = expanded.has(i) ? i + 1 : rows[i]!.end) result.push(i);
  return result;
}
