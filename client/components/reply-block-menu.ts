import type { RefObject } from "react";
import type { Token } from "../vendor/marked";
import type { ExtendedThemeTokens } from "./theme-tokens";
import type { BlockMenuItem } from "./block-menu";
import { useBlockContextMenu, type BlockMenuTarget } from "./use-block-context-menu";
import { blockQuote, insertIntoComposer, selectionMenuTarget, type SelectionMenuTarget } from "./selection-actions";
import { blockSelectionText } from "./markdown/render/block-selection";
import { lexBlock } from "./markdown/lex";
import { selectionViewLoading, selectionViewRetryable } from "../translation/selection";
import type { InlineTranslationState } from "../translation/inline";
import { copyText } from "@getpaseo/plugin/client/ui";
import { COPY_FAILED_MESSAGE } from "../ui/copy-controller";
import { getEnhancerPreferences } from "../preferences";
import { copiedToast, toolbarLabel } from "../i18n/toolbar-strings";
import type { SettingsLanguagePreference } from "../i18n/settings-strings";

export interface ReplyBlockMenuActions {
  copy(text: string): void;
  /** Writes the snippet into the chat's composer; false when there is none on screen. */
  quote(snippet: string): boolean;
  /** The composer took nothing: the text went to the clipboard instead. */
  quoteFallback(text: string): void;
  quoted(): void;
}

/** The block's text as read, and as the composer quotes it: a fence when the block is only code. */
export function replyBlockCopy(markdown: string, codexDirectives: boolean): { text: string; quote: string } {
  const blocks: Token[] = lexBlock(markdown, false, codexDirectives).filter((token) => token.type !== "space" && token.type !== "def");
  const text = blockSelectionText(blocks);
  const code = blocks.length > 0 && blocks.every((block) => block.type === "code");
  return { text, quote: blockQuote(text, code) };
}

/**
 * The rows of a reply block's right-click menu: Copy, Quote and Translate.
 * Over a selection they act on the selection, as the selection bar does;
 * elsewhere on the whole block, and Translate is the block's own translate
 * button, sharing its state.
 */
export function replyBlockMenu(input: {
  language: SettingsLanguagePreference;
  /** The live selection under the click, if any. */
  selection: SelectionMenuTarget | null;
  /** The Markdown the block shows, original or translated. */
  markdown: string;
  codexDirectives: boolean;
  /** The block's translate button; null where it is not offered. */
  translation: InlineTranslationState | null;
  actions: ReplyBlockMenuActions;
}): { items: BlockMenuItem[]; target: BlockMenuTarget } | null {
  const label = (text: string) => toolbarLabel(text, input.language);
  const { selection, actions } = input;
  if (selection) {
    const items: BlockMenuItem[] = [{ id: "block-menu-copy", icon: "copy", label: label("Copy selected"), run: () => actions.copy(selection.text) }];
    const quote = selection.quote;
    if (quote) items.push({ id: "block-menu-quote", icon: "quote", label: label("Quote selected"), run: () => {
      if (quote()) actions.quoted(); else actions.quoteFallback(selection.text);
    } });
    if (selection.translate) items.push({ id: "block-menu-translate", icon: "translate", label: label("Translate selected"), run: selection.translate });
    return { items, target: "selection" };
  }
  const copy = replyBlockCopy(input.markdown, input.codexDirectives);
  if (!copy.text.trim()) return null;
  const items: BlockMenuItem[] = [
    { id: "block-menu-copy", icon: "copy", label: label("Copy"), run: () => actions.copy(copy.text) },
    { id: "block-menu-quote", icon: "quote", label: label("Quote"), run: () => {
      if (actions.quote(copy.quote)) actions.quoted(); else actions.quoteFallback(copy.text);
    } },
  ];
  const state = input.translation;
  if (state) {
    const shown = state.active && state.view?.status === "done";
    const loading = state.active && selectionViewLoading(state.view);
    const retry = state.active && !!state.view && !shown && selectionViewRetryable(state.view);
    items.push(shown ? { id: "block-menu-translate", icon: "original", label: label("Show original"), run: state.toggle }
      : loading ? { id: "block-menu-translate", icon: "translate", label: label("Translating..."), disabled: true, run: () => {} }
        : retry ? { id: "block-menu-translate", icon: "retry", label: label("Retry"), run: state.toggle }
          : { id: "block-menu-translate", icon: "translate", label: label("Translate"), run: state.toggle });
  }
  return { items, target: "block" };
}

export type BlockMenuToast = { show(message: string): void; error(message: string): void };

/**
 * Web: the reply block's right-click menu; returns what an open menu acts on.
 * Copies take the plugin's one copy path (`ui/use-copy.ts`): the SDK's
 * `copyText`, then a toast either way, both made only when a row is chosen.
 */
export function useReplyBlockMenu(ref: RefObject<unknown>, tokens: ExtendedThemeTokens, toast: BlockMenuToast, block: {
  markdown: string; codexDirectives: boolean; translation: InlineTranslationState | null;
}): BlockMenuTarget | null {
  return useBlockContextMenu(ref, tokens, (point) => {
    const language = getEnhancerPreferences().language;
    const element = ref.current as Element | null;
    const copy = (text: string) => {
      copyText(text).then(() => toast.show(copiedToast("Copy", language)),
        () => toast.error(toolbarLabel(COPY_FAILED_MESSAGE, language)));
    };
    return replyBlockMenu({
      language,
      selection: selectionMenuTarget(point),
      markdown: block.markdown,
      codexDirectives: block.codexDirectives,
      translation: block.translation,
      actions: {
        copy,
        quote: (snippet) => insertIntoComposer(snippet, element),
        quoteFallback: copy,
        quoted: () => toast.show(toolbarLabel("Quoted in the message box", language)),
      },
    });
  });
}
