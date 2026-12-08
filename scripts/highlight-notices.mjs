#!/usr/bin/env node
// Writes the licenses of the grammars and themes the server's highlighter
// bundles (`licenses/highlight-grammars-themes.txt`).
//
//   node scripts/highlight-notices.mjs           rewrite the file
//   node scripts/highlight-notices.mjs --check   fail if it is out of date
//
// `@shikijs/langs` and `@shikijs/themes` carry only Shiki's own license, but
// their data comes from `tm-grammars` and `tm-themes`, whose NOTICE files hold
// each grammar's and theme's upstream license. Those two packages are dev
// dependencies, absent from an install (`npm ci --omit=dev`), so the sections
// the highlighter needs are kept in the repository and the install build
// (`build-client.mjs`) copies them, refusing a grammar the file does not cover.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GRAMMAR_NOTICES, bundleHighlight } from "./build-client.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// A section starts with a rule of "=" and its Files: line; license texts hold rules of their own.
const RULE = /^={20,}\n(?=Files:)/m;

/** The sections of a tm-grammars / tm-themes NOTICE: the files each covers, and the section text. */
export function noticeSections(text) {
  return text.split(RULE).slice(1).map((section) => {
    const list = /^Files:\s+(.+)$/m.exec(section)?.[1];
    if (!list) throw new Error(`highlight-notices: a NOTICE section names no files: ${section.slice(0, 80)}`);
    return { files: list.split(",").map((file) => file.trim()), text: section.replace(/^\n+|\n+$/g, "") };
  });
}

const TEXTMATE_BUNDLE_LICENSE = [
  "If not otherwise specified (see below), files in this repository fall under the following license:",
  "",
  "\tPermission to copy, use, modify, sell and distribute this",
  "\tsoftware is granted. This software is provided \"as is\" without",
  "\texpress or implied warranty, and with no claim as to its",
  "\tsuitability for any purpose.",
  "",
  "An exception is made for files in readable text which contain their own license information, or files where an accompanying file exists (in the same directory) with a “-license” suffix added to the base-name name of the original file, and an extension of txt, html, or similar. For example “tidy” is accompanied by “tidy-license.txt”.",
].join("\n");

/**
 * Grammars tm-grammars records no license for, with the license their source
 * states, read from the source at the commit tm-grammars took the grammar from.
 * A grammar whose source commit moves fails here until someone reads it again.
 */
const UNRECORDED = {
  "toml.json": {
    source: "https://github.com/textmate/toml.tmbundle/blob/e82b64c1e86396220786846201e9aa3f0a2d9ca2/Syntaxes/TOML.tmLanguage",
    license: "README.mdown of textmate/toml.tmbundle at e82b64c1e86396220786846201e9aa3f0a2d9ca2",
    text: TEXTMATE_BUNDLE_LICENSE,
  },
  "yaml.json": {
    source: "https://github.com/textmate/yaml.tmbundle/blob/e54ceae3b719506dba7e481a77cea4a8b576ae46/Syntaxes/YAML.tmLanguage",
    license: "README.mdown of textmate/yaml.tmbundle at e54ceae3b719506dba7e481a77cea4a8b576ae46",
    text: TEXTMATE_BUNDLE_LICENSE,
  },
};

/** Sections for the grammars tm-grammars has no NOTICE section for, checked against its record of each source. */
async function unrecordedSections(dir, files) {
  const { grammars } = await import(pathToFileURL(path.join(dir, "index.js")).href);
  return files.map((file) => {
    const known = UNRECORDED[file];
    if (!known) throw new Error(`highlight-notices: tm-grammars has no license for ${file}; find its source's license and add it to UNRECORDED`);
    const record = grammars.find((grammar) => `${grammar.name}.json` === file);
    if (record?.source !== known.source) {
      throw new Error(`highlight-notices: ${file} now comes from ${record?.source}; read that source's license and update UNRECORDED`);
    }
    return [`Files:   ${file}`, `License: ${known.license}`, `Source:  ${known.source}`, "-".repeat(80), known.text].join("\n");
  });
}

async function packageNotice(root, name, wanted) {
  // Neither package exports its package.json or NOTICE, so read them from node_modules.
  const dir = path.join(root, "node_modules", name);
  const { version } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  const sections = noticeSections(readFileSync(path.join(dir, "NOTICE"), "utf8"));
  const found = new Set();
  const kept = [];
  for (const section of sections) {
    const files = section.files.filter((file) => wanted.has(file));
    if (files.length === 0) continue;
    for (const file of files) found.add(file);
    kept.push(section.text.replace(/^Files:\s+.+$/m, `Files:   ${files.join(", ")}`));
  }
  const missing = [...wanted].filter((file) => !found.has(file)).sort();
  if (missing.length > 0) {
    if (name !== "tm-grammars") throw new Error(`highlight-notices: ${name}@${version} NOTICE has no section for ${missing.join(", ")}`);
    kept.push(...await unrecordedSections(dir, missing));
  }
  return [`${name}@${version}`, ...kept].join(`\n${"=".repeat(80)}\n`);
}

/** The notice text for the grammars and themes the highlighter bundles. */
export async function renderGrammarNotices(root = ROOT) {
  const { assets } = await bundleHighlight(root);
  const json = (names) => new Set(names.map((name) => `${name}.json`));
  return [
    "Grammars and themes bundled by Shiki (@shikijs/langs, @shikijs/themes), with their upstream licenses",
    `as collected by tm-grammars and tm-themes. Generated by scripts/highlight-notices.mjs; do not edit.`,
    "",
    await packageNotice(root, "tm-grammars", json(assets.grammars)),
    "",
    await packageNotice(root, "tm-themes", json(assets.themes)),
    "",
  ].join("\n");
}

async function main() {
  const file = path.join(ROOT, GRAMMAR_NOTICES);
  const next = await renderGrammarNotices(ROOT);
  if (process.argv.includes("--check")) {
    let current = "";
    try { current = readFileSync(file, "utf8"); } catch {}
    if (current !== next) throw new Error(`highlight-notices: ${GRAMMAR_NOTICES} is out of date; run node scripts/highlight-notices.mjs`);
    return;
  }
  writeFileSync(file, next);
  console.log(`highlight-notices: wrote ${GRAMMAR_NOTICES}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
