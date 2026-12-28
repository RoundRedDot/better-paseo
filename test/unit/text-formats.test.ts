import { expect, it } from "vitest";
import { diagramMarkdown, parseJsonRows, parseTable, previewKind, visibleJsonRows } from "../../client/details/text-formats";
import { isVideoPath, previewsAsText, workspacePanelOnly } from "../../shared/text-file-rpc";

it("keeps chat reads and workspace-only links independent of panel registration", () => {
  for (const name of [".env.production", ".zshrc", ".mailmap", "Dockerfile.dev", "Jenkinsfile", "Pipfile", ".cursorrules", "NOTICE"]) {
    expect(previewsAsText(name)).toBe(false);
    expect(workspacePanelOnly(name)).toBe(false);
  }
  expect(previewsAsText("app.ts")).toBe(true);
  expect(previewsAsText("notes.txt")).toBe(true);
  expect(workspacePanelOnly("app.groovy")).toBe(true);
  for (const name of ["clip.mp4", "clip.MP4", "clip.m4v", "clip.webm", "clip.mov", "clip.ogv"]) {
    expect(previewsAsText(name), name).toBe(false);
    expect(workspacePanelOnly(name), name).toBe(true);
    expect(isVideoPath(name), name).toBe(true);
  }
  for (const name of ["shot.png", "doc.pdf", "clip.mp4/", "clip"]) expect(isVideoPath(name), name).toBe(false);
  expect(previewKind("a.JSON")).toBe("json");
  expect(previewKind("C:\\folder\\a.TSX")).toBe("text");
  for (const name of ["a.jsonc", "a.json5", "a.jsonl", ".env.test", "notes.txt"]) expect(previewKind(name)).toBe("text");
});

it("parses CRLF, BOM, embedded separators, escaped quotes, newlines and uneven rows", () => {
  expect(parseTable('\uFEFFa,b\r\n"x,y","one""two"\r\n"abc\ndef",,\r\n', ",")).toEqual({
    columns: 3, rows: [["a", "b"], ["x,y", 'one"two'], ["abc\ndef", "", ""]],
  });
  expect(parseTable('a\tb\n"\t"\t""', "\t").rows).toEqual([["a", "b"], ["\t", ""]]);
  expect(parseTable("a,", ",").rows).toEqual([["a", ""]]);
  expect(parseTable("", ",").rows).toEqual([]);
  for (const text of ['"open', 'x"y', '"x"y']) expect(parseTable(text, ",").error).toBe("quotes");
});

it("keeps original JSON tokens and exposes matching descendants with their ancestors", () => {
  const rows = parseJsonRows('{"k" : [9007199254740993,{"dup":false,"dup":"Needle"}],"empty":{}}')!;
  expect(rows.map(row => row.value)).toEqual(["{} (2)", "[] (2)", "9007199254740993", "{} (2)", "false", '"Needle"', "{} (0)"]);
  expect(visibleJsonRows(rows, new Set([0]), "")).toEqual([0, 1, 6]);
  expect(visibleJsonRows(rows, new Set([0, 1]), "")).toEqual([0, 1, 2, 3, 6]);
  expect(visibleJsonRows(rows, new Set(), "needle")).toEqual([0, 1, 3, 5]);
  expect(parseJsonRows('{"key":}')).toBeNull();
  expect(parseJsonRows("null")![0]!.value).toBe("null");
  expect(parseJsonRows('{"a":"b:c","other":1.2e-4}')!.map(row => row.value)).toEqual(["{} (2)", '"b:c"', "1.2e-4"]);
});

it("keeps backticks inside one Mermaid block", () => {
  expect(diagramMarkdown("graph TD\n```\nnext")).toBe("````mermaid\ngraph TD\n```\nnext\n````");
});
