import { lexBlock } from "../components/markdown/lex";
import { inlineText } from "../components/markdown/render/inline-text";
import type { Tokens } from "../vendor/marked";

export function markdownHeadingLine(text: string, anchor: string): number | undefined {
  const used = new Set<string>();
  let line = 1;
  for (const token of lexBlock(text.replace(/\r\n?/g, "\n"), false, false)) {
    if (token.type === "heading") {
      const label = inlineText((token as Tokens.Heading).tokens);
      const base = label.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "").replace(/ /g, "-");
      let slug = base;
      for (let n = 1; used.has(slug); n++) slug = base + "-" + n;
      if (slug === anchor.toLowerCase()) return line;
      used.add(slug);
    }
    line += token.raw.split("\n").length - 1;
  }
}

export function missingHeading(anchor: string, zh: boolean) {
  return zh ? "未找到章节 #" + anchor : "Section not found: #" + anchor;
}
