import React from "react";
import type { Token } from "../vendor/marked";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { blockQuote, insertIntoComposer, type SelectionMenuTarget } from "./selection-actions";
import { blockSelectionText } from "./markdown/render/block-selection";
import { lexBlock } from "./markdown/lex";
import { selectionViewLoading, selectionViewRetryable } from "../translation/selection";
import type { InlineTranslationState } from "../translation/inline";
import { SHOW_ORIGINAL_ICON, TRANSLATE_ICON } from "../translation/ui";
import { TimelineMenu, type TimelineMenuItem } from "../ui/timeline-menu";
import { useCopy } from "../ui/use-copy";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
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
 * The groups of a reply block's right-click menu: Copy and Quote, then
 * Translate. Over a selection they act on the selection, as the selection
 * bar does; elsewhere on the whole block, and Translate is the block's own
 * translate button, sharing its state. Empty when there is nothing to act on.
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
}): TimelineMenuItem[][] {
  const label = (text: string) => toolbarLabel(text, input.language);
  const { selection, actions } = input;
  if (selection) {
    const quote = selection.quote;
    return [[
      { id: "block-menu-copy", icon: "Copy", label: label("Copy selected"), run: () => actions.copy(selection.text) },
      ...(quote ? [{ id: "block-menu-quote", icon: "TextQuote", label: label("Quote selected"), run: () => {
        if (quote()) actions.quoted(); else actions.quoteFallback(selection.text);
      } }] : []),
    ], selection.translate ? [{ id: "block-menu-translate", icon: TRANSLATE_ICON, label: label("Translate selected"), run: selection.translate }] : []];
  }
  const copy = replyBlockCopy(input.markdown, input.codexDirectives);
  if (!copy.text.trim()) return [];
  const state = input.translation;
  const translate: TimelineMenuItem[] = [];
  if (state) {
    const shown = state.active && state.view?.status === "done";
    const loading = state.active && selectionViewLoading(state.view);
    const retry = state.active && !!state.view && !shown && selectionViewRetryable(state.view);
    translate.push(shown ? { id: "block-menu-translate", icon: SHOW_ORIGINAL_ICON, label: label("Show original"), run: state.toggle }
      : loading ? { id: "block-menu-translate", icon: TRANSLATE_ICON, label: label("Translating..."), disabled: true, run: () => {} }
        : retry ? { id: "block-menu-translate", icon: "RotateCw", label: label("Retry"), run: state.toggle }
          : { id: "block-menu-translate", icon: TRANSLATE_ICON, label: label("Translate"), run: state.toggle });
  }
  return [[
    { id: "block-menu-copy", icon: "Copy", label: label("Copy"), run: () => actions.copy(copy.text) },
    { id: "block-menu-quote", icon: "TextQuote", label: label("Quote"), run: () => {
      if (actions.quote(copy.quote)) actions.quoted(); else actions.quoteFallback(copy.text);
    } },
  ], translate];
}

/**
 * Web: a reply block's right-click menu, in the timeline's menu
 * (`ui/timeline-menu.tsx`), as a tool row's is. Mounted only while open.
 */
export function ReplyBlockMenu(props: {
  point: { x: number; y: number };
  selection: SelectionMenuTarget | null;
  markdown: string;
  codexDirectives: boolean;
  translation: InlineTranslationState | null;
  /** Where Quote looks for the chat's composer. */
  element: Element | null;
  tokens: ExtendedThemeTokens;
  onClose(): void;
}) {
  const { copy } = useCopy();
  const toast = useToast();
  const { language } = useEnhancerPreferences();
  const groups = replyBlockMenu({
    language, selection: props.selection, markdown: props.markdown, codexDirectives: props.codexDirectives, translation: props.translation,
    actions: {
      copy: (text) => { void copy(text, { feedback: "toast", label: "Copy" }); },
      quote: (snippet) => insertIntoComposer(snippet, props.element),
      quoteFallback: (text) => { void copy(text, { feedback: "toast", label: "Copy" }); },
      quoted: () => toast.show(toolbarLabel("Quoted in the message box", language)),
    },
  });
  return <TimelineMenu anchor={{ ...props.point, width: 0, height: 0 }} groups={groups} tokens={props.tokens} onClose={props.onClose} />;
}
