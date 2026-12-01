import type { ExtendedThemeTokens } from "../../theme-tokens";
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
  codexDirectives?: boolean;
  literalCodex?: boolean;
  blockSelection?: boolean;
  /**
   * The reply's pane services for its web links (favicon lookup, pane id for
   * the link card); absent outside a Markdown view.
   */
  links?: LinkServices;
  imagePaths?: readonly string[];
  /** Press on a path in the prose; absent: `PathText` falls back to its context. */
  onRevealPath?: (path: string) => void;
  /**
   * The prose's files are on this daemon: a path press reveals one, an HTML
   * link opens in this host's browser, a text file previews. False for a
   * remote task's prose, whose files belong to another daemon; the links then
   * copy their path instead.
   */
  localFiles?: boolean;
}
