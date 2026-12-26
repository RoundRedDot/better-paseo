import type { Token, Tokens } from "../../../vendor/marked";
import { isNetworkOrDevicePath } from "../../../../shared/network-path";
import { isMarkdownPath, previewsAsText } from "../../../../shared/text-file-rpc";
import { isImagePath } from "../../../image-file";
import { normalizePath } from "../../../paths/format-path";
import { lexBlock, type DirectiveMode } from "../lex";

/** Resolve a Markdown destination without stripping characters that may belong to its filename. */
export function resolveLocalLink(path: string, cwd?: string): string {
  if (path === "~" || path.startsWith("~/")) return path;
  if (cwd && /^[A-Za-z]:[\\/]/.test(cwd) && /^\/[A-Za-z]:[\\/]/.test(path)) return normalizePath(path.slice(1));
  if (!cwd || /^(?:[\\/]|[A-Za-z]:[\\/])/.test(path)) return normalizePath(path);
  return normalizePath(`${cwd}/${path}`);
}

/** Paseo locates lines, not columns. An invalid range can still preview the whole file. */
export function fileLocation(target: string): { path: string; lines?: { lineStart: number; lineEnd?: number } } {
  const match = /#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(target) ?? /:(\d+)(?::\d+)?(?:-(\d+))?$/.exec(target);
  if (!match) return { path: target };
  const path = target.slice(0, match.index);
  const lineStart = Number(match[1]);
  const lineEnd = match[2] === undefined ? undefined : Number(match[2]);
  if (!Number.isSafeInteger(lineStart) || lineStart < 1) return { path };
  if (lineEnd !== undefined && (!Number.isSafeInteger(lineEnd) || lineEnd < lineStart)) return { path };
  return { path, lines: { lineStart, lineEnd } };
}

/**
 * The filesystem path a link points at, or null for a web or mail address.
 *
 * `file://` and `sandbox:/` addresses are decoded (the daemon writes a tool's image output as
 * `![Image](file:///…)`, `provider-image-output.ts`); a bare absolute,
 * home-relative or relative path is taken as written, percent escapes
 * decoded.
 */
export function localPath(href: string): string | null {
  // Generated Markdown can prefix the root slash with invisible marks. Preserve marks in filenames.
  const trimmed = href.trim().replace(/^\p{Default_Ignorable_Code_Point}+(?=\/)/u, "");
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("?")) return null;
  if (isNetworkOrDevicePath(trimmed)) return null;
  const file = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(trimmed) ?? /^sandbox:(\/(?!\/).*)$/i.exec(trimmed);
  if (file) {
    const path = decoded(file[1]!);
    if (path === null || isNetworkOrDevicePath(path)) return null;
    // `file:///C:/x.png` names `C:/x.png`.
    return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
  }
  const path = decoded(trimmed);
  if (path === null || isNetworkOrDevicePath(path)) return null;
  // A bare filename with a line number (index.ts:12) looks like a URI scheme.
  if (!/[\\/]/.test(path)) {
    const name = fileLocation(path).path;
    if (name !== path && !name.includes(":") && previewsAsText(name)) return path;
  }
  const windowsDrive = /^[A-Za-z]:[\\/]/.test(trimmed);
  if (!windowsDrive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed)) return null;
  // A word with no separator and no extension ("here") is not a file.
  return /[\\/]/.test(path) || /\.[A-Za-z0-9]+$/.test(path) ? path : null;
}

/** Split a literal fragment delimiter before decoding %23 in a filename. */
export function localDestination(href: string): { path: string; anchor?: string } | null {
  const hash = href.indexOf("#");
  if (hash > 0 && fileLocation(href).path === href) {
    const path = localPath(href.slice(0, hash));
    if (path && isMarkdownPath(path)) {
      const anchor = decoded(href.slice(hash + 1));
      if (anchor === null) return null;
      return anchor ? { path, anchor } : { path };
    }
  }
  const path = localPath(href);
  return path === null ? null : { path };
}

function decoded(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

/** `localPath`, for an image the chat can draw. */
export function localImagePath(href: string): string | null {
  const path = localPath(href);
  return path !== null && isImagePath(path) ? path : null;
}

export type ParagraphPart =
  | { kind: "text"; tokens: Token[] }
  | { kind: "image"; path: string };

/**
 * A paragraph cut at its local images, so each is drawn as an image block
 * and the prose around it stays a paragraph. The host joins consecutive
 * image replies with nothing between them (`![Image](a)![Image](b)`), and a
 * reply may run straight into them, so a paragraph that is only one image is
 * not the only shape. Blank runs between images are dropped; a paragraph with
 * no local image comes back as one text part.
 */
export function splitLocalImages(tokens: readonly Token[] | undefined): ParagraphPart[] {
  const parts: ParagraphPart[] = [];
  let run: Token[] = [];
  const flush = () => {
    if (run.some((token) => !(token.type === "text" && token.raw.trim() === ""))) {
      parts.push({ kind: "text", tokens: run });
    }
    run = [];
  };
  for (const token of tokens ?? []) {
    const path = token.type === "image" ? localImagePath(token.href) : null;
    if (path === null) {
      run.push(token);
      continue;
    }
    flush();
    parts.push({ kind: "image", path });
  }
  flush();
  return parts;
}

export function cellImagePath(cell: Tokens.TableCell) {
  const token = cell.tokens[0];
  return cell.tokens.length === 1 && token?.type === "image" ? localImagePath(token.href) : null;
}

const NO_IMAGES: readonly string[] = [];

/** The file images the reply renders, in Markdown order. */
export function replyImagePaths(text: string, codexDirectives: boolean | DirectiveMode): readonly string[] {
  if (!text.includes("![")) return NO_IMAGES;
  const paths = new Set<string>();
  const visit = (tokens: readonly Token[]) => {
    for (const token of tokens) {
      if (token.type === "paragraph") {
        for (const part of splitLocalImages((token as Tokens.Paragraph).tokens)) {
          if (part.kind === "image") paths.add(part.path);
        }
      }
      if (token.type === "table") {
        const table = token as Tokens.Table;
        for (const row of [table.header, ...table.rows]) {
          for (const cell of row) {
            const path = cellImagePath(cell);
            if (path) paths.add(path);
          }
        }
      }
      if (token.type === "blockquote") visit((token as Tokens.Blockquote).tokens);
      if (token.type === "list") {
        for (const item of (token as Tokens.List).items) visit(item.tokens);
      }
    }
  };
  visit(lexBlock(text, false, codexDirectives));
  return paths.size === 0 ? NO_IMAGES : [...paths];
}
