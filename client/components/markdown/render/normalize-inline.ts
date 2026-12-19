import type { Token, Tokens } from "../../../vendor/marked";
import { normalizeMentionInlineBreaks } from "../mention";
import { decodeEntities } from "./text";
import { fileLocation, localPath } from "./local-path";

function normalizeComparableUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function sameLinkDestination(href: string, candidateRaw: string): boolean {
  const targetHref = decodeEntities(href).trim();
  const candidate = decodeEntities(candidateRaw).trim();
  if (!targetHref || !candidate) return false;
  if (targetHref === candidate) return true;

  const targetLocal = localPath(targetHref);
  if (targetLocal !== null) {
    const candidateLocal = localPath(candidate);
    if (candidateLocal === null) return false;
    return targetLocal === candidateLocal || fileLocation(targetLocal).path === fileLocation(candidateLocal).path;
  }

  const targetUrl = normalizeComparableUrl(targetHref);
  if (targetUrl !== null) {
    const candidateUrl = normalizeComparableUrl(candidate);
    return candidateUrl !== null && targetUrl === candidateUrl;
  }

  return false;
}

function splitParenCandidate(afterOpen: string, expectedClose: string): { candidate: string; restText: string } | null {
  let depth = 0;
  let closeIdx = -1;
  for (let i = 0; i < afterOpen.length; i += 1) {
    const ch = afterOpen[i]!;
    if (ch === "(" || ch === "\uFF08") {
      depth += 1;
      continue;
    }
    if (ch === ")" || ch === "\uFF09") {
      if (depth > 0) {
        depth -= 1;
        continue;
      }
      if (ch === expectedClose) {
        closeIdx = i;
        break;
      }
      return null;
    }
  }
  if (closeIdx <= 0) return null;
  const candidate = afterOpen.slice(0, closeIdx).trim();
  if (!candidate || /\s/.test(candidate)) return null;
  return { candidate, restText: afterOpen.slice(closeIdx + 1) };
}

/**
 * Normalizes inline runs before rendering or measuring:
 * 1. Replaces a hard break immediately after leading `<at>` mention(s) with a space.
 * 2. Drops a redundant parenthesized destination right after a Markdown link when it
 *    merely echoes the link's own `href` (e.g. `[View](/tmp/a.html) (file:///tmp/a.html)`
 *    or `[View](/tmp/a.html)\uFF08\`file:///tmp/a.html\`\uFF09`), so the prose displays only the
 *    Markdown link and reveals the path/URL on hover via the link card.
 */
export function normalizeInlineRuns(tokens: readonly Token[] | undefined): readonly Token[] | undefined {
  const runs = normalizeMentionInlineBreaks(tokens);
  if (!runs || runs.length < 2) return runs;

  let out: Token[] | null = null;
  const len = runs.length;

  for (let i = 0; i < len; i += 1) {
    const token = runs[i]!;
    if (token.type !== "link" || (token as Tokens.Link).autolink) {
      if (out !== null) out.push(token);
      continue;
    }

    const link = token as Tokens.Link;
    const next = runs[i + 1];
    if (!next || next.type !== "text" || next.tokens) {
      if (out !== null) out.push(token);
      continue;
    }

    const openLead = /^[ \t]*([(\uFF08])/.exec(next.text);
    if (openLead) {
      const openChar = openLead[1]!;
      const expectedClose = openChar === "\uFF08" ? "\uFF09" : ")";
      const afterOpen = next.text.slice(openLead[0].length);

      // `[label](target) (\`target\`)` or `[label](https://a.io) (https://a.io)`
      if (afterOpen === "" && i + 3 < len) {
        const inner = runs[i + 2]!;
        const closer = runs[i + 3]!;
        const candidate =
          inner.type === "codespan" ? inner.text : inner.type === "link" ? (inner as Tokens.Link).href : null;
        if (
          candidate !== null &&
          closer.type === "text" &&
          !closer.tokens &&
          closer.text.startsWith(expectedClose) &&
          sameLinkDestination(link.href, candidate)
        ) {
          if (out === null) out = runs.slice(0, i);
          out.push(token);
          const restText = closer.text.slice(expectedClose.length);
          const restRaw = closer.raw.startsWith(expectedClose) ? closer.raw.slice(expectedClose.length) : restText;
          if (restText !== "") out.push({ type: "text", raw: restRaw, text: restText } as Token);
          i += 3;
          continue;
        }
      }

      // `[label](target) (file:///target)` where target remained plain text inside parens.
      const split = splitParenCandidate(afterOpen, expectedClose);
      if (split && sameLinkDestination(link.href, split.candidate)) {
        if (out === null) out = runs.slice(0, i);
        out.push(token);
        if (split.restText !== "") {
          out.push({ type: "text", raw: split.restText, text: split.restText } as Token);
        }
        i += 1;
        continue;
      }
    }

    if (out !== null) out.push(token);
  }

  return out ?? runs;
}
