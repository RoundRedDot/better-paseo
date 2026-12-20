import type { Token, Tokens } from "../../../vendor/marked";
import { citationLabel, type CodexToken } from "../codex";
import { mentionLabel, type MentionToken } from "../mention";
import { normalizeInlineRuns } from "./normalize-inline";
import { decodeEntities, softBreaks } from "./text";

/** The visible text of an inline run, for measuring and summaries. */
export function inlineText(tokens: readonly Token[] | undefined, literalCodex = false): string {
  const runs = normalizeInlineRuns(tokens);
  if (!runs) return "";
  let out = "";
  for (const token of runs) {
    switch (token.type) {
      case "codex": {
        const codex = token as unknown as CodexToken;
        out += literalCodex ? token.raw : codex.kind === "browser" ? "" : citationLabel(codex);
        break;
      }
      case "mention":
        out += mentionLabel(token as unknown as MentionToken);
        break;
      case "text":
        out += token.tokens ? inlineText(token.tokens, literalCodex) : softBreaks(decodeEntities(token.text));
        break;
      case "escape":
      case "codespan":
        out += token.text;
        break;
      case "br":
        out += "\n";
        break;
      case "html":
        out += token.raw;
        break;
      case "image":
        out += token.text;
        break;
      default: {
        const children = (token as Tokens.Generic).tokens;
        out += children ? inlineText(children, literalCodex) : (token.raw ?? "");
      }
    }
  }
  return out;
}
