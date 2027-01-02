import { describe, expect, it } from "vitest";
import { createBlockCache, splitBlocks } from "../../client/components/markdown/blocks";
import { lexBlock } from "../../client/components/markdown/lex";
import { codexPath, urlFileName, type CodexToken } from "../../client/components/markdown/codex";

const browser = '::browser-complete{title="验证候选版翻译成功"}';
const review = '::code-comment{title="[P1] Fix it" body="Use a \\"safe\\" value." file="/repo/a.ts" start=10 end=12 priority=1}';
const citation = ':codex-file-citation{path="/repo/report.pdf" purpose="source" artifact_kind="document" page_number="4"}';
const template = '::artifact-template{skill_name="artifact-template-report" skill_directory="/repo/skill" display_name="Report" artifact_kind="document"}';
const memory = '<oai-mem-citation>\n<citation_entries>\nMEMORY.md:10-12|note=[Relevant context]\n</citation_entries>\n<rollout_ids>\nid\n</rollout_ids>\n</oai-mem-citation>';

describe("Codex directives", () => {
  it("preserves streaming boundaries for bracketed widgets", () => {
    const marker = '【genui|{"app_block":{"content":"<section>1|2</section>"}}】';
    expect(lexBlock(marker)[0]).toMatchObject({ kind: "app", body: "<section>1|2</section>" });
    expect(lexBlock('【genui|{"list_automations":{}}】')[0]).toMatchObject({ kind: "automation-list" });
    for (const bad of [marker.slice(0, -1) + "\uE201", marker.replace(/<section>.*<\/section>/, "text"),
      marker.replace("1|2", "\n"), marker.replace("}}", '},"extra":1}')]) {
      expect(lexBlock(bad)[0]?.type).not.toBe("codex");
    }
    const cache = createBlockCache();
    const reply = "Before\n" + marker + "\nAfter";
    for (let i = 1; i <= reply.length; i++) {
      expect(splitBlocks(reply.slice(0, i), cache, true, true)).toEqual(splitBlocks(reply.slice(0, i)));
    }
  });

  it.each(["git-stage", "git-commit"])("recognizes standalone %s only in Codex replies", kind => {
    const source = `::${kind}{cwd="/repo/project"}`;
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", kind, raw: source });
    expect(lexBlock(source, false, "browser")[0]?.type).not.toBe("codex");
    for (const invalid of [source.slice(0, -1), `::${kind}{}`, `::${kind}{cwd=" "}`, source + " text",
      "text " + source, "~~~\n" + source + "\n~~~", source.replace("{", "{\n")]) {
      expect(lexBlock(invalid).some(t => t.type === "codex")).toBe(false);
    }
    const cache = createBlockCache();
    const reply = "Before\n" + source + "\nAfter";
    for (let i = 1; i <= reply.length; i++) {
      expect(splitBlocks(reply.slice(0, i), cache, true, true)).toEqual(splitBlocks(reply.slice(0, i)));
    }
  });
  it("recognizes only complete standalone automation widgets", () => {
    const task = '\uE200genui\uE202{"automation":{"id":"Automation_test"}}\uE201';
    const list = '\uE200genui\uE202{"list_automations":{}}\uE201';
    expect(lexBlock(task)[0]).toMatchObject({ kind: "automation", attrs: { id: "Automation_test" } });
    expect(lexBlock(list)[0]).toMatchObject({ kind: "automation-list" });
    for (const text of [task.slice(0, -1), task.replace("{", "{!"), task.replace("automation", "other"),
      task.replace("Automation_test", ""), list.replace("{}", "[]"), list.replace("{}", '{"extra":1}'),
      "prefix " + task, task + " suffix", "~~~\n" + task + "\n~~~"]) {
      expect(lexBlock(text).some(token => token.type === "codex")).toBe(false);
    }
    expect(lexBlock(task, false, false)[0]?.type).toBe("paragraph");
  });

  it("maps standalone visualizations to local output files only", () => {
    const marker = '\uE200visualize\uE202{"path":"/repo/a b.html"}\uE201';
    expect(lexBlock(marker)[0]).toMatchObject({
      type: "codex", kind: "citation", target: "local", raw: marker,
      attrs: { path: "/repo/a b.html", purpose: "output" },
    });
    for (const text of [marker.slice(0, -1), marker.replace("path", "other"), marker.replace("{", "{!"),
      marker.replace("/repo", "https://example.com"), marker.replace(".html", ".txt"),
      "prefix " + marker, marker + " suffix", "`" + marker + "`", "```\n" + marker + "\n```"]) {
      expect(lexBlock(text).some((token) => token.type === "codex")).toBe(false);
    }
    expect(lexBlock(marker, false, false)[0]?.type).toBe("paragraph");
  });

  it("parses known blocks and preserves the original source", () => {
    for (const [source, kind] of [[browser, "browser"], [review, "review"], [template, "template"], [memory, "memory"]]) {
      const token = lexBlock(source!)[0];
      expect(token).toMatchObject({ type: "codex", kind, raw: source });
    }
  });
  it("parses browser-complete alone in browser mode and leaves the Codex set literal", () => {
    expect(lexBlock(browser, false, "browser")[0]).toMatchObject({ type: "codex", kind: "browser", attrs: { title: "验证候选版翻译成功" } });
    for (const source of [review, template, citation, memory, '::code-comment{title="Check this" file="a.ts"}']) {
      expect(JSON.stringify(lexBlock(source, false, "browser"))).not.toContain('"type":"codex"');
    }
    expect(lexBlock(browser, false, "none")[0]?.type).not.toBe("codex");
    // The inline form a harness appends after prose.
    const inline = lexBlock(`Done. ${browser}`, false, "browser")[0];
    expect(inline).toMatchObject({ type: "paragraph", tokens: [expect.objectContaining({ type: "text" }), expect.objectContaining({ type: "codex", kind: "browser" })] });
    expect(JSON.stringify(lexBlock(`Done. ${review}`, false, "browser"))).not.toContain('"type":"codex"');
    // Code and unfinished directives stay literal.
    for (const source of [`\`${browser}\``, `\`\`\`text\n${browser}\n\`\`\``, '::browser-complete{title="unfinished']) {
      expect(JSON.stringify(lexBlock(source, false, "browser"))).not.toContain('"type":"codex"');
    }
  });
  it("parses citations inside prose", () => {
    expect(lexBlock(`See ${citation} now`)[0]).toMatchObject({ type: "paragraph", tokens: [
      { type: "text" }, { type: "codex", kind: "citation", attrs: { path: "/repo/report.pdf", page_number: "4" } }, { type: "text" },
    ] });
  });
  it("keeps code and malformed or unknown directives literal", () => {
    for (const source of [`\`\`\`text\n${browser}\n\`\`\``, `\`${citation}\``, '::browser-complete{title="unfinished', ':codex-file-citation{purpose="source"}', '::created-thread{}', '::other{title="x"}']) {
      expect(JSON.stringify(lexBlock(source))).not.toContain('"type":"codex"');
    }
  });
  it("keeps the older review format in one block", () => {
    const source = '::code-comment{file="src/a.ts" line="42" severity="P1"}\nDetails.\n::';
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", kind: "review", body: "Details.", attrs: { line: "42", severity: "P1" } });
  });
  it("accepts a review with a title and no body", () => {
    const source = '::code-comment{title="Check this" file="src/a.ts"}';
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", kind: "review", attrs: { title: "Check this" } });
  });
  it("does not swallow later paragraphs, fenced delimiters, or another review", () => {
    const first = '::code-comment{title="First" file="a.ts"}';
    const second = '::code-comment{file="b.ts"}\nDetails.\n::';
    for (const suffix of ['\n\nParagraph.\n\n```\n::\n```\n\nAfter', `\n\n${second}`]) {
      const tokens = lexBlock(first + suffix);
      expect(tokens[0]).toMatchObject({ type: "codex", raw: first });
    }
  });
  it("retains a fenced delimiter inside a legacy review body", () => {
    const source = '::code-comment{file="a.ts"}\nDetails.\n\n```text\n::\n```\n\nMore.\n::';
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", body: 'Details.\n\n```text\n::\n```\n\nMore.' });
  });
  it("recognizes a legacy review with a blank line after its header", () => {
    const source = '::code-comment{file="a.ts"}\n\nDetails.\n::';
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", body: "Details." });
  });
  it("parses escaped quotes without consuming neighboring text", () => {
    const source = '::browser-complete{title="A \\"quoted\\" result"}';
    expect(lexBlock(source)[0]).toMatchObject({ type: "codex", attrs: { title: 'A "quoted" result' } });
    expect(lexBlock(source + ' trailing')[0]?.type).not.toBe("codex");
  });
  it("keeps streamed block boundaries consistent with a fresh parse", () => {
    const source = `Before\n\n${browser}\n\nAfter ${citation}\n\n${memory}`;
    const cache = createBlockCache();
    for (let end = 1; end <= source.length; end++) {
      const part = source.slice(0, end);
      expect(splitBlocks(part, cache), `prefix ${end}`).toEqual(splitBlocks(part));
      expect(splitBlocks(part, cache).join("")).toBe(part);
    }
  });
  it("reparses a streamed multiline legacy review after its closing delimiter", () => {
    for (const title of ['', 'title="Check this" ']) {
      const source = `::code-comment{${title}file="src/a.ts" severity="P1"}\nFirst.\n\nSecond.\n\nThird.\n::\n\nAfter`;
      const cache = createBlockCache();
      for (let end = 1; end <= source.length; end++) {
        const part = source.slice(0, end);
        expect(splitBlocks(part, cache), `prefix ${end}`).toEqual(splitBlocks(part));
      }
    }
  });
  it("reparses a legacy review immediately after prose when its closing delimiter arrives", () => {
    const source = 'Intro text\n::code-comment{file="a.ts"}\n\nBody one.\n\nBody two.\n::\n\nAfter';
    const cache = createBlockCache();
    for (let end = 1; end <= source.length; end++) {
      const part = source.slice(0, end);
      expect(splitBlocks(part, cache), `prefix ${end}`).toEqual(splitBlocks(part));
    }
  });
  it("reparses multiline attributes in every supported directive", () => {
    for (const header of [
      '::browser-complete{title="a\n\nb\n\nc"}',
      '::artifact-template{display_name="a\n\nb\n\nc" artifact_kind=document skill_name=s}',
      ':codex-file-citation{path="/a.pdf" purpose=output title="a\n\nb\n\nc"}',
    ]) {
      const source = `Intro.\n\n${header}\n\nAfter.`;
      const cache = createBlockCache();
      for (let end = 1; end <= source.length; end++) {
        const part = source.slice(0, end);
        expect(splitBlocks(part, cache), `prefix ${end}`).toEqual(splitBlocks(part));
      }
    }
  });
  it("preserves percent characters in raw citation paths", () => {
    for (const path of ['/repo/report%20final.pdf', '/repo/100%real.pdf']) {
      const source = `:codex-file-citation{path="${path}" purpose="output"}`;
      expect(lexBlock(source)[0]).toMatchObject({ type: "codex", attrs: { path } });
      expect(codexPath(path)).toBe(path);
    }
    expect(codexPath('file:///repo/report%20final.pdf')).toBe('/repo/report final.pdf');
  });
  it("reuses stable blocks after a completed review", () => {
    const cache = createBlockCache();
    const source = `${review}\n\nOne.\n\nTwo.\n\nThree.\n\n`;
    splitBlocks(source, cache);
    splitBlocks(source + 'More', cache);
    expect(cache.verifiedCount).toBeGreaterThan(0);
  });
  it("keeps reusing blocks after a fenced review example", () => {
    const cache = createBlockCache();
    const source = '```text\n::code-comment{file="a.ts"}\nDetails.\n```\n\nOne.\n\nTwo.\n\nThree.\n\n';
    splitBlocks(source, cache);
    splitBlocks(source + 'More', cache);
    expect(cache.verifiedCount).toBeGreaterThan(0);
  });
  it("keeps reusing stable blocks while a review remains unclosed", () => {
    for (const head of ['::code-comment{title="T" file="a.ts"}\nDescription.', '::code-comment{file="a.ts"}\nDescription.', '::code-comment{invalid}']) {
      const cache = createBlockCache();
      const source = `${head}\n\nOne.\n\nTwo.\n\nThree.\n\n`;
      splitBlocks(source, cache);
      splitBlocks(source + 'More code: { value: true }', cache);
      expect(cache.verifiedCount).toBeGreaterThan(0);
    }
  });
  it("can leave directive examples literal in non-assistant content", () => {
    expect(lexBlock(browser, false, false)[0]?.type).not.toBe("codex");
    expect(lexBlock(browser, false, true)[0]?.type).toBe("codex");
    const cache = createBlockCache();
    const text = `Before\n${browser}\n\nAfter`;
    expect(splitBlocks(text, cache, true)).toEqual(splitBlocks(text, undefined, true));
    expect(splitBlocks(text, cache, false)).toEqual(splitBlocks(text, undefined, false));
    expect(splitBlocks(text, cache, true)).toEqual(splitBlocks(text, undefined, true));
  });
});

const essay = ':::writing{variant="document" id="73148"}\n第一次学骑自行车\n\n每当看见小区里的小朋友骑着自行车经过，我就十分羡慕。\n\n夕阳把我的影子拉得长长的。\n:::';

describe("Codex writing blocks", () => {
  it("reads a writing block across its paragraphs, up to the closing line", () => {
    const tokens = lexBlock(`写好了：\n\n${essay}\n\nAfter.`);
    const writing = tokens.find((token) => token.type === "codex");
    // marked folds the single newline after the closing line into it.
    expect(writing).toMatchObject({ kind: "writing", raw: `${essay}\n\n`, closed: true, attrs: { variant: "document", id: "73148" } });
    const section = (writing as unknown as CodexToken).sections![0]!;
    expect(section.label).toBeNull();
    expect(section.tokens.filter((token) => token.type === "paragraph")).toHaveLength(3);
    expect(tokens.at(-1)).toMatchObject({ type: "paragraph", raw: "After." });
  });
  it("splits a reply so the whole block stays one block", () => {
    const source = `写好了：\n\n${essay}\n\nAfter.`;
    expect(splitBlocks(source)).toEqual(["写好了：\n\n", `${essay}\n\n`, "After."]);
  });
  it("takes the rest of a reply while the closing line is still to come", () => {
    const open = essay.slice(0, essay.lastIndexOf("\n:::"));
    expect(lexBlock(open)[0]).toMatchObject({ type: "codex", kind: "writing", closed: false, raw: open });
  });
  it("shows a header still arriving as an empty writing card, and a broken one as text", () => {
    expect(lexBlock(':::writing{variant="docu')[0]).toMatchObject({ type: "codex", kind: "writing", closed: false, sections: [] });
    expect(lexBlock(':::writing{variant="document\nBody')[0]?.type).not.toBe("codex");
    expect(lexBlock(':::writing{variant="document"} trailing\nBody\n:::')[0]?.type).not.toBe("codex");
  });
  it("ignores a closing line inside a fence, and leaves a fenced writing block as code", () => {
    const fenced = ':::writing{variant="standard" id="1"}\n```\n:::\n```\nDone.\n:::';
    const token = lexBlock(fenced)[0] as unknown as CodexToken;
    expect(token).toMatchObject({ kind: "writing", closed: true, raw: fenced });
    expect(token.sections![0]!.text).toContain("Done.");
    expect(JSON.stringify(lexBlock(`\`\`\`text\n${essay}\n\`\`\``))).not.toContain('"type":"codex"');
  });
  it("splits two or more tones into alternatives and drops a single marker", () => {
    const toned = ':::writing{variant="chat_message" id="2"}\n---tone 正式\n各位家长好。\n\n---tone 亲切\n大家好呀！\n:::';
    const token = lexBlock(toned)[0] as unknown as CodexToken;
    expect(token.sections!.map((section) => [section.label, section.text.trim()])).toEqual([["正式", "各位家长好。"], ["亲切", "大家好呀！"]]);
    const single = lexBlock(':::writing{variant="chat_message" id="3"}\n---tone 正式\n各位家长好。\n:::')[0] as unknown as CodexToken;
    expect(single.sections!.map((section) => [section.label, section.text.trim()])).toEqual([[null, "各位家长好。"]]);
  });
  it("keeps the streamed split equal to a fresh one", () => {
    const source = `Intro.\n\n${essay}\n\nAfter.\n\n:codex-file-citation{path="/repo/a.pdf" purpose="output"}\n\n:codex-file-citation{path="/repo/b.png" purpose="output"}\n\nEnd.`;
    const cache = createBlockCache();
    for (let end = 1; end <= source.length; end++) {
      const part = source.slice(0, end);
      expect(splitBlocks(part, cache), `prefix ${end}`).toEqual(splitBlocks(part));
      expect(splitBlocks(part, cache).join("")).toBe(part);
    }
  });
});

describe("Codex output files, follow-ups and created threads", () => {
  it("joins output files on consecutive lines into one block", () => {
    const a = ':codex-file-citation{path="/repo/a.pdf" purpose="output"}';
    const b = ':codex-file-citation{path="/repo/b.xlsx" purpose="output"}';
    expect(splitBlocks(`Done.\n\n${a}\n\n${b}\n\nAfter.`)).toEqual(["Done.\n\n", `${a}\n\n${b}\n\n`, "After."]);
  });
  it("names what a citation points at", () => {
    const read = (path: string, extra = "") => lexBlock(`:codex-file-citation{path="${path}" purpose="output"${extra}}`)[0];
    expect(read("https://example.com/files/report.pdf")).toMatchObject({ kind: "citation", target: "url" });
    expect(read("/repo/report.pdf", ' mode="live"')).toMatchObject({ kind: "citation", target: "local" });
    expect(read("//server/share/report.pdf")).toMatchObject({ kind: "citation", target: "name" });
    expect(urlFileName("https://example.com/files/%E6%8A%A5%E5%91%8A.pdf")).toBe("报告.pdf");
    expect(urlFileName("https://example.com/")).toBe("example.com");
  });
  it("reads a list of follow-ups as one block, and one inside other text inline", () => {
    const list = '还可以：\n- :codex-followup[改成三年级版本]{prompt="把作文改成适合三年级的版本"}\n- :codex-followup[导出 PDF]{prompt="导出成 A4 PDF"}\n\nAfter.';
    const tokens = lexBlock(list);
    expect(tokens.find((token) => token.type === "codex")).toMatchObject({ kind: "followups", items: [
      { label: "改成三年级版本", prompt: "把作文改成适合三年级的版本" }, { label: "导出 PDF", prompt: "导出成 A4 PDF" },
    ] });
    const mixed = JSON.stringify(lexBlock('- First item\n- :codex-followup[Next]{prompt="Do \\"next\\""}'));
    expect(mixed).toContain('"kind":"followup"');
    expect(mixed).toContain('Do \\"next\\"');
  });
  it("reads a created thread and leaves one without an id as text", () => {
    expect(lexBlock('::created-thread{threadId="abc"}')[0]).toMatchObject({ type: "codex", kind: "thread" });
    expect(lexBlock('::created-thread{clientThreadId="q1"}')[0]).toMatchObject({ type: "codex", kind: "thread" });
    expect(lexBlock('::created-thread{other="x"}')[0]?.type).not.toBe("codex");
  });
});
