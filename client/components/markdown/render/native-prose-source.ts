import { INCOMPLETE_IMAGE_PLACEHOLDER } from "remend";
import type { Token, Tokens } from "../../../vendor/marked";
import { decodeEntities, isPathLike, softBreaks } from "./text";
import { inlineText } from "./inline-text";
import { localDestination, localImagePath, localPath } from "./local-path";
import { lexBlock } from "../lex";
import { parseWebLink } from "../../../tools/web-link";
import { publicHost } from "../../../../shared/public-host";
import { hasMentionInline, mentionLabel, type MentionToken } from "../mention";
import { normalizeInlineRuns } from "./normalize-inline";

export type ProseLink = { kind: "path" | "file" | "url"; target: string; copyLabel?: string; anchor?: string };
export const PROSE_CODE_PATH_PREFIX = "bc-prose://path/";
export interface NativeProseSource {
  markdown: string;
  links: ProseLink[];
  /** Sites (origins) of the web links, in order, whether or not their favicon was placed. */
  hosts: string[];
}

/**
 * The favicon to put in front of a host's link, or null for none. The native
 * view draws an image that never loads as an empty box, so the caller gives
 * only one known to load: the site's own, or Google's as a data URI.
 */
export type FaviconPolicy = (host: string) => string | null;

// lexBlock shares immutable token trees across virtual row mounts. Keep only
// their pure projections: a web link must pick up the current favicon policy.
const sitesByTokens = new WeakMap<readonly Token[], readonly string[]>();
const inlineSources = new WeakMap<readonly Token[], NativeProseSource>();
const blockSources = new WeakMap<readonly Token[], NativeProseSource>();

/**
 * The sites (origins) a block's web links point at, in order, without
 * building its source: what a block must watch for favicons. A block without
 * web links gets the same empty array every time.
 */
export function webLinkSites(tokens: readonly Token[] | undefined): readonly string[] {
  if (!tokens) return NO_SITES;
  const cached = sitesByTokens.get(tokens);
  if (cached) return cached;
  const sites: string[] = [];
  const seen = new Set<string>();
  const visit = (runs: readonly Token[] | undefined) => {
    for (const token of normalizeInlineRuns(runs) ?? []) {
      if (token.type === "link") {
        const origin = localPath(token.href) === null ? parseWebLink(token.href)?.origin : undefined;
        // Public sites only: drawing a link never requests this machine or the local network.
        const site = origin && publicHost(new URL(origin).hostname) ? origin : undefined;
        if (site && !seen.has(site)) { seen.add(site); sites.push(site); }
      }
      visit((token as Tokens.Generic).tokens);
      if (token.type === "list") for (const item of (token as Tokens.List).items) visit(item.tokens);
    }
  };
  visit(tokens);
  const result = sites.length ? sites : NO_SITES;
  sitesByTokens.set(tokens, result);
  return result;
}
const NO_SITES: readonly string[] = [];

/** Visible text cannot introduce new Markdown syntax in the native parser. */
export function escapeProse(text: string): string {
  return text.replace(/[\\`*_[\]{}()<>#+.!|~&-]/g, "\\$&");
}

/**
 * Escapes standalone raw prose so 4-space or tab indentation cannot turn into
 * an indented code block container in GFM `EnrichedMarkdown`.
 */
export function escapeStandaloneProse(text: string): string {
  return escapeProse(text).replace(/(^|\n)([ \t]+)/g, (_, lead: string, indent: string) => {
    const expanded = indent.replace(/\t/g, "    ");
    return expanded.length >= 4 ? lead + expanded.replace(/ /g, "\u00a0") : lead + indent;
  });
}

function code(text: string): string {
  const width = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1;
  const fence = "`".repeat(width);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim() !== "") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Re-emit parsed runs, preserving our literal HTML, breaks, image labels and path actions. */
function proseWriter(favicon?: FaviconPolicy) {
  const links: ProseLink[] = [];
  const hosts: string[] = [];
  const seenHosts = new Set<string>();
  /**
   * The favicon in front of a web link, as the native view's inline image. It
   * sits OUTSIDE the link: an image inside a link makes UIKit's text drag
   * throw on a long press (`NSMutableRLEArray replaceObjectsInRange: Out of
   * bounds` from `_UITextStorageDraggableGeometry draggableObjectsForTextRange:`),
   * which quits the app. A word joiner goes first, because the native view
   * takes an image right after a line break (or at the very start) for a
   * full-width block image; a no-break space keeps the icon on the label's line.
   */
  const lead = (href: string): string => {
    const host = parseWebLink(href)?.origin;
    if (!host || !publicHost(new URL(host).hostname)) return "";
    if (!seenHosts.has(host)) { seenHosts.add(host); hosts.push(host); }
    const source = favicon?.(host);
    return source ? `\u2060![](${source})\u00a0` : "";
  };
  const link = (label: string, kind: ProseLink["kind"], target: string, copyLabel?: string, anchor?: string) => {
    const index = links.push({ kind, target, copyLabel, anchor }) - 1;
    const prefix = kind === "path" ? PROSE_CODE_PATH_PREFIX : "bc-prose://";
    return `[${label}](${prefix}${index})`;
  };
  // Links are bold (the native link style has no weight): a label is wrapped
  // once, and `bold` drops the markers of a `strong` inside it.
  const walk = (runs: readonly Token[] = [], bold = false, inLink = false): string => (normalizeInlineRuns(runs) ?? []).map((token): string => {
    switch (token.type) {
      case "text": return token.tokens ? walk(token.tokens, bold, inLink) : escapeProse(softBreaks(decodeEntities(token.text)));
      case "escape": return escapeProse(token.text);
      case "br": return "\n";
      case "html": return escapeProse(token.raw);
      case "mention": return escapeProse(mentionLabel(token as unknown as MentionToken));
      case "codespan": {
        const label = code(token.text);
        return isPathLike(token.text) ? link(bold ? label : `**${label}**`, "path", token.text) : label;
      }
      case "strong": return bold ? walk(token.tokens, true, inLink) : `**${walk(token.tokens, true, inLink)}**`;
      case "em": return `_${walk(token.tokens, bold, inLink)}_`;
      case "del": return `~~${walk(token.tokens, bold, inLink)}~~`;
      case "link": {
        const destination = localDestination(token.href);
        const content = walk(token.tokens, true, true);
        const label = bold ? content : `**${content}**`;
        if (destination) return link(label, "file", destination.path, inlineText(token.tokens), destination.anchor);
        return lead(token.href) + link(label, "url", token.href);
      }
      case "image": {
        const label = escapeProse(token.text || token.href);
        if (inLink || token.href === INCOMPLETE_IMAGE_PLACEHOLDER) return label;
        const path = localPath(token.href);
        return link(bold ? label : `**${label}**`, path === null ? "url" : "file", path ?? token.href, path === null ? undefined : token.text || token.href);
      }
      default: return escapeProse((token as Tokens.Generic).raw ?? "");
    }
  }).join("");
  return { inline: walk, links, hosts };
}

export function nativeProseSource(tokens: readonly Token[], favicon?: FaviconPolicy): NativeProseSource {
  const cached = inlineSources.get(tokens);
  if (cached) return cached;
  const writer = proseWriter(favicon);
  const source = { markdown: writer.inline(tokens), links: writer.links, hosts: writer.hosts };
  if (!source.hosts.length) inlineSources.set(tokens, source);
  return source;
}

/** Local images and styled mentions retain their own renderers off iOS native prose. */
export function hasCodexInline(tokens: readonly Token[]): boolean {
  return tokens.some((token) => token.type === "codex" || ("tokens" in token && token.tokens && hasCodexInline(token.tokens)));
}

export function nativeParagraphs(tokens: readonly Token[]): boolean {
  return !hasCodexInline(tokens) && !hasMentionInline(tokens) && tokens.some((token) => token.type === "paragraph" || token.type === "text") && tokens.every((token) =>
    token.type === "space" || ((token.type === "paragraph" || token.type === "text") &&
      !token.tokens?.some((run) => run.type === "image" && localImagePath(run.href) !== null)));
}

export function nativeList(token: Token): boolean {
  if (token.type !== "list") return false;
  const list = token as Tokens.List;
  // Keep custom nested markers, loose-item spacing, checkboxes and embedded blocks.
  return !list.loose && list.items.every((item) => !item.task &&
    item.tokens.some((child) => child.type === "paragraph" || child.type === "text") &&
    item.tokens.every((child) => child.type === "space" || nativeParagraphs([child])));
}

export function nativeBlockSource(tokens: readonly Token[], favicon?: FaviconPolicy): NativeProseSource {
  const cached = blockSources.get(tokens);
  if (cached) return cached;
  const writer = proseWriter(favicon);
  const blocks = (runs: readonly Token[]): string => runs.map((token): string => {
    if (token.type === "space") return "";
    if (token.type === "list") return (token as Tokens.List).items.map((item, index) => {
      const list = token as Tokens.List;
      const marker = list.ordered ? `${(typeof list.start === "number" ? list.start : 1) + index}. ` : "- ";
      const body = blocks(item.tokens).split("\n");
      return marker + body.map((line, row) => row === 0 ? line : " ".repeat(marker.length) + line).join("\n");
    }).join("\n");
    return writer.inline((token as Tokens.Paragraph).tokens ?? [token]);
  }).filter(Boolean).join("\n\n");
  const source = { markdown: blocks(tokens), links: writer.links, hosts: writer.hosts };
  if (!source.hosts.length) blockSources.set(tokens, source);
  return source;
}

/** Batch up to eight paragraphs / 8 KiB; an oversized single paragraph stays intact. */
export function groupNativeParagraphs(blocks: readonly string[],
  classify: (raw: string) => boolean = (raw) => nativeParagraphs(lexBlock(raw, true)),
): string[] {
  const groups: string[] = [];
  let pending = "";
  let count = 0;
  const flush = () => { if (pending) groups.push(pending); pending = ""; count = 0; };
  for (const raw of blocks) {
    if (!classify(raw)) { flush(); groups.push(raw); continue; }
    if (count === 8 || pending.length + raw.length > 8192) flush();
    pending += raw;
    count += 1;
  }
  flush();
  return groups;
}
