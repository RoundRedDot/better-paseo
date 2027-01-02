import type { MarkedToken, Tokens } from "../../vendor/marked";

const kinds = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;

// A trailing label normally loses its brackets during streaming link repair.
export function isAlertPrefix(line: string): boolean {
  const prefix = /^ {0,3}>[ \t]?(\[!?[A-Z]*\]?)$/.exec(line)?.[1];
  return !!prefix && kinds.some((kind) => `[!${kind}]`.startsWith(prefix));
}

export function quoteAlert(quote: Tokens.Blockquote) {
  const paragraph = quote.tokens[0] as MarkedToken | undefined;
  if (paragraph?.type !== "paragraph") return;
  const first = paragraph.tokens[0] as MarkedToken | undefined;
  if (first?.type !== "text") return;
  const kind = kinds.find((name) => first.raw.startsWith(`[!${name}]`));
  if (!kind) return;
  const end = kind.length + 3;
  if (paragraph.text.length > end && !/\s/.test(paragraph.text[end]!)) return;

  // Keep the original tokens for copy and selection, including the marker.
  const body = quote.tokens.slice(1);
  const inline = paragraph.tokens.slice(1);
  const raw = first.raw.slice(end).trimStart();
  if (raw) inline.unshift({ ...first, raw, text: first.text.slice(end).trimStart() });
  else if (inline[0]?.type === "br") inline.shift();
  if (inline.length) {
    body.unshift({ ...paragraph, raw: paragraph.raw.slice(end).trimStart(), text: paragraph.text.slice(end).trimStart(), tokens: inline });
  }
  return { kind, body };
}
