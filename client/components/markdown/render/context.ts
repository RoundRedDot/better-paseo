import type { ExtendedThemeTokens } from "../../theme-tokens";
import type { DirectiveMode } from "../lex";
import type { MarkdownStyles, MarkdownVariant, VariantMetrics } from "./styles";
import type { LinkServices } from "../../use-link-card";

/**
 * Everything a block needs besides its own source. Built once per
 * `[tokens, variant]` (and the two callbacks), so a theme or font change
 * rebuilds this object and the blocks re-render, but nothing is lexed again.
 */
export interface RenderContext {
  renderText?(text: string): import("react").ReactNode;
  styles: MarkdownStyles;
  tokens: ExtendedThemeTokens;
  metrics: VariantMetrics;
  variant: MarkdownVariant;
  /** Compact only: fenced code starts folded to a one-line summary. */
  collapseCode: boolean;
  /**
   * iOS draws prose as plain `Text` while the reply streams: every native
   * Markdown view is a UITextView, and each streamed commit that moves the
   * list notifies all of them (see `prose.tsx`). Settled prose goes native.
   */
  plainProse?: boolean;
  /** Which structured directives this Markdown source may carry. */
  directives?: DirectiveMode;
  /**
   * An assistant reply, from any provider: the Feishu bridge's markup in it
   * (an opening turn phase tag, a `feishu-decision` block) is drawn, and so
   * is the cross-provider `::browser-complete` marker.
   */
  assistantReply?: boolean;
  literalCodex?: boolean;
  blockSelection?: boolean;
  /** Space outside this Markdown root for the reply's first-line translate button. */
  replyGutter?: number;
  /**
   * The reply's pane services for its web links (favicon lookup, pane id for
   * the link card); absent outside a Markdown view.
   */
  links?: LinkServices;
  imagePaths?: readonly string[];
  /** Press on a path in the prose; absent: `PathText` falls back to its context. */
  onRevealPath?: (path: string, onMissing?: () => void) => void;
}
