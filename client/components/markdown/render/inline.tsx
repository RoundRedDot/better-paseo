import React, { useState } from "react";
import { Platform, type TextStyle } from "react-native";
import { INCOMPLETE_IMAGE_PLACEHOLDER } from "remend";
import type { Token, Tokens } from "../../../vendor/marked";
import { openLink } from "../../open-link";
import { PathText } from "../../../ui/path-text";
import { useFilePreview } from "../../../details/file-preview";
import { CHAR_RATIO_DIGIT, CHAR_RATIO_MONO, CODE_CHIP_PADDING, MENTION_CHIP_PADDING } from "./styles";
import type { RenderContext } from "./context";
import { codeSurface } from "../../host-font-escape";
import { decodeEntities, isPathLike, softBreaks } from "./text";
import { inlineText } from "./inline-text";
import { localDestination, localPath } from "./local-path";
import { LocalLink, labelled } from "./local-link";
import { ProseSpan } from "../../../ui/prose-text";
import { useCopy } from "../../../ui/use-copy";
import { citationLabel, codexPath, type CodexToken } from "../codex";
import { MentionSpan } from "./mention-span";
import { ColorCode, COLOR_SWATCH_GAP, colorSwatchSize } from "./color-swatch";
import { inlineColor } from "../color";
import { openIdPattern } from "../../../../shared/mention-avatar";
import { mentionLabel, type MentionToken } from "../mention";
import { useEnhancerPreferences } from "../../../preferences";
import { resolveLanguage } from "../../../i18n/settings-strings";
import { normalizeInlineRuns } from "./normalize-inline";
import { InlineFollowup } from "./codex-cards";
import { parseWebLink } from "../../../tools/web-link";
import { publicHost } from "../../../../shared/public-host";
import { InlineFavicon, inlineFaviconWidth } from "../../inline-favicon";

import { LINK_HREF_ATTRIBUTE, LINK_PANE_ATTRIBUTE } from "../../link-card-model";
import { dashKey, ensureLinkHoverStyle, linkHoverProps } from "./link-hover";

export { inlineText } from "./inline-text";

/** The inline form harnesses append to prose, drawn like the completion card's label and title. */
function InlineBrowserComplete({ token, context }: { token: CodexToken; context: RenderContext }) {
  const { language } = useEnhancerPreferences();
  const zh = resolveLanguage(language) === "zh";
  const title = token.attrs.title ?? "";
  const label = zh ? "浏览器操作已结束" : "Browser operation ended";
  return <ProseSpan selectable style={{ color: context.tokens.foregroundMuted }}>{title ? `${label} · ${title}` : label}</ProseSpan>;
}

/**
 * Inline runs as `ProseSpan`s (nested `Text` off iOS). Every node is
 * selectable, and the order of runs is the order of the source, so a
 * selection copies the prose.
 */
export function renderInline(
  tokens: readonly Token[] | undefined,
  context: RenderContext,
  keyPrefix: string,
  /** Inside a heading or `strong`: a code span keeps the bold weight. */
  inBold = false,
  inLink = false,
): React.ReactNode[] {
  const runs = normalizeInlineRuns(tokens);
  if (!runs) return [];
  const { styles } = context;
  const codeStyle = inBold ? styles.codeSpanBold : styles.codeSpan;
  const mentionStyle = inBold ? styles.mentionBold : styles.mention;
  const out: React.ReactNode[] = [];

  runs.forEach((token, index) => {
    const key = `${keyPrefix}i${index}`;
    switch (token.type) {
      case "codex": {
        const citation = token as unknown as CodexToken;
        if (context.literalCodex) { out.push(citation.raw); return; }
        if (citation.kind === "browser") {
          out.push(<InlineBrowserComplete key={key} token={citation} context={context} />);
          return;
        }
        if (citation.kind === "followup") {
          const item = citation.items?.[0];
          if (item) out.push(<InlineFollowup key={key} item={item} context={context} />);
          return;
        }
        const label = citationLabel(citation);
        const chip = { backgroundColor: context.tokens.v2.surface1, color: context.tokens.foregroundMuted };
        if (citation.target === "url") {
          const url = citation.attrs.path!;
          out.push(<ProseSpan key={key} accessibilityRole="link" onPress={() => openLink(url, context.links?.openBrowserBeside)} style={context.styles.link}>
            <ProseSpan style={chip}>{label}</ProseSpan></ProseSpan>);
          return;
        }
        const path = citation.target === "name" ? null : codexPath(citation.attrs.path!);
        if (path === null) { out.push(<ProseSpan key={key} style={chip}>{label}</ProseSpan>); return; }
        out.push(<LocalLink key={key} path={path} label={label} context={context}><ProseSpan style={chip}>{label}</ProseSpan></LocalLink>);
        return;
      }
      case "mention": {
        const label = mentionLabel(token as unknown as MentionToken);
        const spacing = inlineMentionSpacing(runs[index - 1], runs[index + 1], context.metrics.bodySize);
        const { userId, name } = token as unknown as MentionToken;
        const style = spacing ? [mentionStyle, spacing] : mentionStyle;
        const text = context.renderText ? context.renderText(label) : label;
        out.push(openIdPattern.test(userId)
          ? <MentionSpan key={key} tokens={context.tokens} openId={userId} style={style} nameColor={styles.paragraph.color} name={context.renderText ? context.renderText(name) : name}>{text}</MentionSpan>
          : <ProseSpan key={key} selectable style={style}>{text}</ProseSpan>);
        return;
      }
      case "text":
        // A list item's text token wraps its own inline run.
        if (token.tokens && token.tokens.length > 0) {
          out.push(...renderInline(token.tokens, context, key, inBold, inLink));
        } else {
          out.push(context.renderText ? context.renderText(softBreaks(decodeEntities(token.text))) : softBreaks(decodeEntities(token.text)));
        }
        return;
      case "escape":
        out.push(context.renderText ? context.renderText(token.text) : token.text);
        return;
      case "br":
        out.push("\n");
        return;
      case "html":
        // HTML is shown as the source the author wrote, never interpreted.
        out.push(context.renderText ? context.renderText(token.raw) : token.raw);
        return;
      case "codespan": {
        if (isPathLike(token.text)) {
          const pathStyle: TextStyle = { ...codeStyle, color: context.tokens.codePath, fontWeight: "700" };
          if (context.renderText) {
            out.push(<LocalLink key={key} path={token.text} context={context}><ProseSpan style={pathStyle}>{context.renderText(token.text)}</ProseSpan></LocalLink>);
            return;
          }
          out.push(<CodePath key={key} path={token.text} context={context} style={pathStyle} />);
          return;
        }
        const text = context.renderText ? context.renderText(token.text) : token.text;
        // A span that is wholly a colour (`#e91e63`, `rgb(…)`) shows it in a
        // swatch before the code, as GitHub does; the text stays as written.
        const color = inlineColor(token.text);
        if (color) {
          out.push(<ColorCode key={key} color={color} style={codeStyle} tokens={context.tokens} codeSize={context.metrics.codeSize}>{text}</ColorCode>);
          return;
        }
        out.push(
          <ProseSpan key={key} selectable {...(codeSurface as object)} style={codeStyle}>
            {text}
          </ProseSpan>,
        );
        return;
      }
      case "strong":
        out.push(
          <ProseSpan key={key} selectable style={styles.strong}>
            {renderInline(token.tokens, context, key, true, inLink)}
          </ProseSpan>,
        );
        return;
      case "em":
        out.push(
          <ProseSpan key={key} selectable style={styles.emphasis}>
            {renderInline(token.tokens, context, key, inBold, inLink)}
          </ProseSpan>,
        );
        return;
      case "del":
        out.push(
          <ProseSpan key={key} selectable style={styles.strike}>
            {renderInline(token.tokens, context, key, inBold, inLink)}
          </ProseSpan>,
        );
        return;
      case "link": {
        // A code path in a link's label must not replace its destination on hover.
        const children = renderInline(token.tokens, { ...context, links: undefined }, key, inBold, true);
        const local = localDestination(token.href);
        const spacing = inlineLinkSpacing(runs[index - 1], runs[index + 1], context.metrics.bodySize);
        out.push(
          local !== null ? (
            <LocalLink key={key} markdownLink path={local.path} anchor={local.anchor} label={inlineText(token.tokens, context.literalCodex)} context={context} spacing={spacing}>
              {children}
            </LocalLink>
          ) : (
            <WebLink key={key} href={token.href} before={runs[index - 1]} context={context} spacing={spacing}>{children}</WebLink>
          ),
        );
        return;
      }
      case "image": {
        // Images are not drawn in a chat row; the alt text links to the image.
        // A linked image is the outer link’s label, never a second press target.
        const label = token.text !== "" ? token.text : token.href;
        if (inLink || token.href === INCOMPLETE_IMAGE_PLACEHOLDER) {
          out.push(label);
          return;
        }
        // A file links as a path does; `openLink` refuses `file:`. (A
        // local image in a paragraph is drawn as the image, in `blocks.tsx`;
        // this is one in a heading, a list item or a table cell.)
        const local = localPath(token.href);
        if (local !== null) {
          out.push(
            <LocalLink key={key} markdownLink path={local} label={label} context={context}>
              {label}
            </LocalLink>,
          );
          return;
        }
        out.push(<WebLink key={key} href={token.href} before={runs[index - 1]} context={context}>{[label]}</WebLink>);
        return;
      }
      default:
        out.push(token.raw ?? "");
    }
  });
  return out;
}

/** A path in inline code: a text file opens in the details panel, as a file link does. */
function CodePath({ path, context, style }: { path: string; context: RenderContext; style: TextStyle }) {
  const preview = useFilePreview(context);
  return <PathText path={path} tokens={context.tokens} verbatim inline
    linkCardPane={context.links?.pane} onReveal={context.onRevealPath} onOpen={preview ?? undefined} style={style} />;
}

function inlineLinkSpacing(before: Token | undefined, after: Token | undefined, bodySize: number): TextStyle | undefined {
  if (Platform.OS !== "web") return;
  const left = before && before.type !== "br" && /[\p{L}\p{N}\p{P}]$/u.test(before.raw.slice(-2));
  const right = after && /^[\p{L}\p{N}\p{P}]/u.test(after.raw.slice(0, 2)) && after.type !== "br" && after.type !== "link";
  if (left || right) return { marginLeft: left ? bodySize / 4 : 0, marginRight: right ? bodySize / 4 : 0 };
}
function inlineMentionSpacing(before: Token | undefined, after: Token | undefined, bodySize: number): TextStyle | undefined {
  if (Platform.OS !== "web") return;
  const left = before && before.type !== "br" && (before.type === "mention" || /[\p{L}\p{N}\p{P}]$/u.test(before.raw.slice(-2)));
  const right = after && after.type !== "br" && (after.type === "mention" || /^[\p{L}\p{N}\p{P}]/u.test(after.raw.slice(0, 2)));
  if (left || right) return { marginLeft: left ? Math.round(bodySize / 4) : 0, marginRight: right ? Math.round(bodySize / 4) : 0 };
}

/** The favicon's edge for body text: a little under the font size, as Codex sets it. */
export function linkFaviconSize(bodySize: number): number {
  return Math.max(12, Math.round(bodySize * 0.875));
}

function faviconInset(before: Token | undefined): number {
  if (Platform.OS !== "android") return 0;
  // A word space already separates the attachment from the preceding text.
  return before && before.type !== "br" && !/\s$/.test(before.raw) ? 6 : 2;
}

function faviconSite(web: ReturnType<typeof parseWebLink>) {
  return Platform.OS === "ios" || !web || !publicHost(new URL(web.origin).hostname) ? null : web.origin;
}

const PRESSED: TextStyle = { opacity: 0.6 };

/**
 * A web address in prose: the site's favicon, then the label, in the link
 * colour. `onPress` on a Text, not a Pressable wrapper: a link sits mid
 * sentence, and a View there would break the line box and drop the text out
 * of the paragraph's selection range. No `href`: React Native Web would
 * render a real anchor and the click would navigate the app window itself.
 *
 * The favicon is a fixed-size view inside the run: React Native Web lays it
 * out `inline-flex`, Android as an inline attachment. iOS reaches this only
 * on its plain-text fallback (`RNUITextView` runs), which cannot hold a view,
 * so it keeps the label alone there; its native prose places the favicon
 * itself (`native-prose-source.ts`).
 */
function WebLink({ href, context, children, spacing, before }: {
  href: string; before?: Token; context: RenderContext; children: React.ReactNode[]; spacing?: TextStyle;
}) {
  const [pressed, setPressed] = useState(false);
  const { copy } = useCopy();
  const lookup = context.links?.favicon ?? null;
  const isWeb = Platform.OS === "web";
  if (isWeb) ensureLinkHoverStyle(context.tokens.link);
  const web = parseWebLink(href);
  // A favicon is asked of a public site only: a link to this machine or the
  // local network (a dev server, a router) is never requested by drawing it.
  const site = faviconSite(web);
  const favicon = site
    ? <InlineFavicon key="favicon" site={site} inset={faviconInset(before)} size={linkFaviconSize(context.metrics.bodySize)} tokens={context.tokens} lookup={lookup} />
    : null;
  return (
    <ProseSpan
      selectable
      accessibilityRole="link"
      onPress={() => openLink(href, context.links?.openBrowserBeside)}
      // Web dims on `:active` through the page rule; native has no rule.
      {...(isWeb
        // The page's link card reads the address from the link's own element;
        // only an http(s) link has a card (a mailto: link has none).
        ? { dataSet: {
          ...linkHoverProps.dataSet,
          bcdash: dashKey(context.tokens.link),
          bclinkarrow: "",
          ...(web && context.links && {
            [LINK_HREF_ATTRIBUTE.slice("data-".length)]: href,
            [LINK_PANE_ATTRIBUTE.slice("data-".length)]: context.links.pane,
          }),
        } }
        : {
          onLongPress: () => void copy(href, { feedback: "toast", label: "Copy link" }),
          onPressIn: () => setPressed(true),
          onPressOut: () => setPressed(false),
        })}
      style={spacing
        ? [context.styles.link, spacing]
        : pressed ? [context.styles.link, PRESSED] : context.styles.link}
    >
      {favicon ? [favicon, labelled(children, isWeb)] : labelled(children, isWeb)}
    </ProseSpan>
  );
}

/**
 * East Asian wide characters (CJK, kana, hangul, full-width forms): a full em
 * whatever the face, where Latin text averages `ratio` of one.
 */
const WIDE = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/g;

const DIGIT = /[0-9]/g;

/**
 * Estimated width of plain text: wide characters at 1 em, digits at least at
 * a tabular figure's advance, the rest at `ratio`.
 */
export function textWidth(text: string, size: number, ratio: number): number {
  const wide = text.match(WIDE)?.length ?? 0;
  const digits = text.match(DIGIT)?.length ?? 0;
  const rest = text.length - wide - digits;
  return wide * size + digits * size * Math.max(ratio, CHAR_RATIO_DIGIT) + rest * size * ratio;
}

/**
 * Estimate the widest line, including breaks nested inside formatting. A chip is wider than the text it holds:
 * the code face is wider than the UI face and the chip carries padding of its
 * own, so code is measured on its own terms.
 */
export function inlineWidth(tokens: readonly Token[] | undefined, size: number, ratio: number, bodySize = size): number {
  if (!tokens) return 0;
  let longest = 0;
  let current = 0;
  const walk = (runs: readonly Token[]) => {
    const normalized = normalizeInlineRuns(runs) ?? [];
    for (const [index, token] of normalized.entries()) {
      switch (token.type) {
        case "br":
          if (current > longest) longest = current;
          current = 0;
          break;
        case "text":
          if (token.tokens) walk(token.tokens);
          else current += textWidth(softBreaks(decodeEntities(token.text)), size, ratio);
          break;
        case "link":
          if (faviconSite(parseWebLink(token.href))) {
            current += inlineFaviconWidth(linkFaviconSize(bodySize), faviconInset(normalized[index - 1]));
          }
          if (token.tokens) walk(token.tokens);
          break;
        case "codespan":
          current += textWidth(token.text, size, CHAR_RATIO_MONO) + CODE_CHIP_PADDING * 2;
          if (inlineColor(token.text)) current += colorSwatchSize(size) + COLOR_SWATCH_GAP;
          break;
        case "mention":
          current += textWidth(mentionLabel(token as unknown as MentionToken), size, ratio) + MENTION_CHIP_PADDING * 2;
          break;
        case "escape":
        case "image":
          current += textWidth(token.text, size, ratio);
          break;
        default: {
          const children = (token as Tokens.Generic).tokens;
          if (children) walk(children);
          else current += textWidth(token.raw ?? "", size, ratio);
        }
      }
    }
  };
  walk(tokens);
  return Math.max(longest, current);
}
